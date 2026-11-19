-- 가천-AXAM 첫 스키마 (2026-11-19 초안, 같은 날 검토 의견 반영)
-- 기준: 01_기획/FRD.md, 01_기획/PRD.md · 쉬운 설명: 01_기획/데이터구조.md
--
-- 전제
--   * DB에 닿는 길은 둘뿐이다: Next.js 서버(service_role)의 읽기·쓰기, 교수 계정(authenticated)의 읽기.
--   * 학생은 계정이 없고 DB에 직접 닿지 않는다 (anon 권한 없음).
--     "자기 응시 하나만"은 서버가 응시 코드로 연 세션(서명 쿠키)으로 가린다.
--   * 교수는 로그인한 계정으로 자기 시험만 읽는다 (RLS). 쓰기는 서버를 거친다.
--   * 남은 시간과 A 묶음(AI 꺼짐)은 서버가 판정한다.
--     단계(응시 중·확인 질문 중)와 시험 AI 질문 횟수는 서버가 먼저 보고, 줄이 들어올 때 DB가 한 번 더 막는다.
--   * 상태는 7절의 두 함수로만 바꾼다 (상태 변경과 상태 변화 기록이 한 트랜잭션).
--   * 확장(extension)은 쓰지 않는다. pg_trgm·pgvector는 도구 검색 단계에서 넣는다.
--   * 작은 목록은 여러 테이블이 함께 쓰면 enum, 한 테이블만 쓰면 check로 둔다.

-- ============================================================
-- 1. 타입
-- ============================================================

-- 시험 상태: 작성 중 → 점검 중 → 준비 완료 → 응시 중 → 채점 중 → 채점 완료
create type public.exam_status as enum ('draft', 'checking', 'ready', 'open', 'grading', 'graded');

-- 응시 상태: 코드 발급 → 입장(언어 선택·안내) → 응시 중 → 확인 질문 중 → 번역 확인 → 완료
create type public.attempt_status as enum ('issued', 'entered', 'in_progress', 'followup', 'translation_check', 'completed');

-- 묶음: A 지식 재생 · B 적용·분석 · C 평가 · D 생성
create type public.bundle as enum ('A', 'B', 'C', 'D');

-- 응시 언어
create type public.exam_language as enum ('ko', 'en', 'zh');

-- 확인 질문 유형: 근거 / 조건 변화
create type public.followup_kind as enum ('reason', 'condition_change');

-- ============================================================
-- 2. 기록을 지키는 함수 (트리거용, API에 드러나지 않는 private 스키마)
-- ============================================================

create schema if not exists private;

-- 쌓기만 하는 테이블: 고치기·지우기를 막는다.
create function private.append_only() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'append-only: % on %.% is not allowed', tg_op, tg_table_schema, tg_table_name;
end;
$$;

-- 한 번 적으면 못 바꾸는 테이블: 빈 칸을 채우는 것만 되고, 적힌 값 바꾸기·지우기는 막는다.
create function private.fill_once() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_column text;
begin
  if tg_op = 'DELETE' then
    raise exception 'fill-once: DELETE on %.% is not allowed', tg_table_schema, tg_table_name;
  end if;

  select o.key into v_column
  from jsonb_each(to_jsonb(old)) as o
  where o.value <> 'null'::jsonb
    and o.value is distinct from (to_jsonb(new) -> o.key)
  limit 1;

  if v_column is not null then
    raise exception 'fill-once: %.%.% is already written', tg_table_schema, tg_table_name, v_column;
  end if;
  return new;
end;
$$;

-- 시험 내용 잠금: 준비 완료 뒤에는 근거 자료·문항·소문항·채점 기준·공통 질문을 바꿀 수 없다.
-- 트리거 인자로 상태를 하나 주면 그 상태까지는 허용한다 (문항 번역은 'ready'까지).
-- "점검 중에는 묶음만"처럼 더 세밀한 규칙은 서버가 지킨다.
create function private.lock_exam_content() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_rows jsonb[] := '{}';
  v_row jsonb;
  v_status public.exam_status;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_rows := array_append(v_rows, to_jsonb(old));
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_rows := array_append(v_rows, to_jsonb(new));
  end if;

  foreach v_row in array v_rows loop
    -- 행에 있는 열쇠로 시험을 찾는다.
    -- 시험을 못 찾으면(상태가 null) 통과한다. 두 경우뿐이다:
    --   (1) 문항 → 소문항 → 기준 항목처럼 부모를 지워서 따라 지워지는 줄. 부모 줄에서 이미 검사했다.
    --   (2) 없는 부모를 가리키는 새 줄. 바로 뒤에 외래 키가 막는다.
    select e.status into v_status
    from public.exams as e
    where e.id = coalesce(
      (v_row ->> 'exam_id')::bigint,
      (select m.exam_id from public.materials as m where m.id = (v_row ->> 'material_id')::bigint),
      (select q.exam_id from public.questions as q where q.id = (v_row ->> 'question_id')::bigint),
      (select q.exam_id
         from public.subquestions as s
         join public.questions as q on q.id = s.question_id
        where s.id = (v_row ->> 'subquestion_id')::bigint),
      (select q.exam_id
         from public.followup_samples as f
         join public.subquestions as s on s.id = f.subquestion_id
         join public.questions as q on q.id = s.question_id
        where f.id = (v_row ->> 'followup_sample_id')::bigint)
    );

    if v_status::text not in ('draft', 'checking') and v_status::text is distinct from tg_argv[0] then
      raise exception 'exam content is locked: % on %.% (exam status %)', tg_op, tg_table_schema, tg_table_name, v_status;
    end if;
  end loop;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- 시험 줄 지키기: 위의 잠금과 교수별 읽기 가림이 모두 이 줄에 기대므로 이 줄부터 지킨다.
-- 주인은 못 바꾼다. 규칙표 버전은 작성 중·점검 중에만 바꾼다.
-- 상태는 앞으로만 간다 (점검 중 → 작성 중 [다시 고치기]만 예외). 시험은 지우지 않는다.
create function private.guard_exam() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'exams: DELETE is not allowed';
  end if;

  if new.professor_id <> old.professor_id then
    raise exception 'exams: professor_id cannot change';
  end if;
  if new.rulebook_version <> old.rulebook_version and old.status not in ('draft', 'checking') then
    raise exception 'exams: rulebook_version is fixed after status %', old.status;
  end if;
  if new.status < old.status and not (old.status = 'checking' and new.status = 'draft') then
    raise exception 'exams: status cannot go back from % to %', old.status, new.status;
  end if;
  return new;
end;
$$;

-- 응시 줄 지키기: 타이머 기준 시각·언어·가명·소속 시험이 조용히 바뀌지 않게 한다.
-- 소속 시험과 가명 ID는 못 바꾼다. 언어·시작 시각·확인 질문 시작 시각·하이라이트 배정은 한 번 적히면 고정이다.
-- 상태는 앞으로만 가고, 입장 번호는 줄어들지 않는다.
create function private.guard_attempt() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.exam_id <> old.exam_id or new.pseudonym <> old.pseudonym then
    raise exception 'attempts: exam_id and pseudonym cannot change';
  end if;
  if (old.language is not null and new.language is distinct from old.language)
     or (old.started_at is not null and new.started_at is distinct from old.started_at)
     or (old.followup_started_at is not null and new.followup_started_at is distinct from old.followup_started_at)
     or (old.highlights_on is not null and new.highlights_on is distinct from old.highlights_on) then
    raise exception 'attempts: language, started_at, followup_started_at, highlights_on are fixed once written';
  end if;
  if new.status < old.status then
    raise exception 'attempts: status cannot go back from % to %', old.status, new.status;
  end if;
  if new.session_no < old.session_no then
    raise exception 'attempts: session_no cannot decrease';
  end if;
  return new;
end;
$$;

-- 단계에 맞는 줄만 받기 (answer_id가 있는 표의 insert 트리거).
--   * answer_revisions: 답안은 응시 중에만, 확인 답변은 확인 질문 중에만 쌓인다.
--   * ai_turns: 응시 중에만 쌓인다. 답을 받은 질문(answered)은 소문항의 질문 횟수를 넘으면 받지 않는다.
--   * sentences (인자 'after'): 답안 문장은 제출 뒤에만, 확인 답변 문장은 확인 질문이 끝난 뒤에만 나눈다.
-- 응시 줄을 함께 잠가(for share) 상태 변경과 줄을 세운다. 그래서 시간 끝 자동 제출과
-- 마지막 자동 저장이 겹쳐도, 제출 처리 뒤에 답안 줄이 더 쌓이지 않는다.
create function private.check_attempt_stage() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
  v_stage public.attempt_status;
  v_ok boolean;
  v_limit integer;
begin
  -- 확인 답변 줄이면 기준 단계가 '확인 질문 중', 아니면 '응시 중'. (ai_turns에는 is_followup 칸이 없어 '응시 중')
  if coalesce((to_jsonb(new) ->> 'is_followup')::boolean, false) then
    v_stage := 'followup'::public.attempt_status;
  else
    v_stage := 'in_progress'::public.attempt_status;
  end if;

  select a.status into v_status
  from public.attempts as a
  where a.id = (select w.attempt_id from public.answers as w where w.id = new.answer_id)
  for share of a;

  if tg_argv[0] = 'after' then
    v_ok := v_status > v_stage;
  else
    v_ok := v_status = v_stage;
  end if;

  if v_ok is not true then
    raise exception 'wrong stage: insert on %.% is not allowed (attempt status %)', tg_table_schema, tg_table_name, v_status;
  end if;

  -- 시험 AI 질문 횟수: 답을 받은 질문만 센다. 답안 칸을 잠가, 동시에 온 질문도 하나씩 센다.
  if tg_table_name = 'ai_turns' then
    if new.outcome = 'answered' then
      select s.ai_question_limit into v_limit
      from public.answers as w
      join public.subquestions as s on s.id = w.subquestion_id
      where w.id = new.answer_id
      for no key update of w;

      if (select count(*)
            from public.ai_turns as t
           where t.answer_id = new.answer_id and t.outcome = 'answered') >= v_limit then
        raise exception 'ai question limit reached (answer %, limit %)', new.answer_id, v_limit;
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- ============================================================
-- 3. 시험 준비 (교수 설정 · 시험 전 점검)
-- ============================================================

-- 교수: 로그인 계정과 이름. 여기 있는 계정만 시험을 만들 수 있다. 줄은 팀이 SQL로 직접 넣는다.
create table public.professors (
  id uuid primary key references auth.users (id),
  name text not null,
  created_at timestamptz not null default now()
);
alter table public.professors enable row level security;

-- 묶음 규칙표: 버전마다 한 줄. 묶음별 해도 됨·하면 안 됨·확인 질문 유형을 rules에 담는다.
-- 학생 안내와 시험 AI 지시문이 모두 이 한 줄에서 문구를 가져온다.
-- rules 모양: {"B": {"allowed": [...], "forbidden": [...], "followup_kinds": ["reason", "condition_change"]}, ...}
create table public.rulebooks (
  version text primary key,
  rules jsonb not null check (jsonb_typeof(rules) = 'object' and rules ?& array['A', 'B', 'C', 'D']),
  created_at timestamptz not null default now()
);
alter table public.rulebooks enable row level security;

-- 규칙표 첫 버전: FRD 6절 "묶음별 판별 규칙" 표 그대로.
-- A는 AI가 꺼져 있어 조건 변화 질문을 쓰지 않는다. C·D의 확인 질문 유형은 아직 정하지 않아 임시로 '근거'만 둔다.
-- 문구를 고치려면 이 줄을 고치지 않고 새 버전을 넣는다 (쌓기만 하는 표).
insert into public.rulebooks (version, rules) values ('v1', $json$
{
  "A": {
    "allowed": [],
    "forbidden": ["전부 (AI 꺼짐)"],
    "followup_kinds": ["reason"]
  },
  "B": {
    "allowed": ["개념의 정의와 설명", "근거 자료 위치 안내"],
    "forbidden": ["이론을 사례에 적용하기", "쓸 이론 골라 주기", "답안 작성·수정", "답안 평가", "대안 제시"],
    "followup_kinds": ["reason", "condition_change"]
  },
  "C": {
    "allowed": ["개념의 정의와 설명", "근거 자료 위치 안내", "제시문과 관계없는 일반 예시"],
    "forbidden": ["틀린 곳 알려 주기", "제시문 문장의 맞고 틀림 판단", "고쳐 쓰기", "답안 작성·평가"],
    "followup_kinds": ["reason"]
  },
  "D": {
    "allowed": ["개념의 정의와 설명", "근거 자료 위치 안내", "아이디어 여러 개 나열 (어느 것이 좋은지는 말하지 않음)"],
    "forbidden": ["입장 정해 주기", "근거 만들어 주기", "골라 주거나 완성하기", "부작용·대응 대신 검토", "답안 작성·수정"],
    "followup_kinds": ["reason"]
  }
}
$json$::jsonb);

-- 시험: 누구의 시험인지, 제목, 상태, 시험 시간, 쓴 규칙표 버전. 시험은 지우지 않는다.
create table public.exams (
  id bigint generated always as identity primary key,
  professor_id uuid not null references public.professors (id),
  title text not null,
  status public.exam_status not null default 'draft',
  duration_minutes integer not null check (duration_minutes > 0),
  rulebook_version text not null references public.rulebooks (version),
  created_at timestamptz not null default now()
);
alter table public.exams enable row level security;
create index exams_professor_id_idx on public.exams (professor_id);

-- 근거 자료: 시험에 올린 PDF 한 개. 원본 파일은 Storage에 있다. 올린 파일은 같은 경로에 덮어쓰지 않는다.
create table public.materials (
  id bigint generated always as identity primary key,
  exam_id bigint not null references public.exams (id),
  kind text not null default 'lecture' check (kind in ('lecture', 'textbook', 'other')),
  file_name text not null,
  storage_path text not null unique,
  created_at timestamptz not null default now()
);
alter table public.materials enable row level security;
create index materials_exam_id_idx on public.materials (exam_id);

-- 근거 자료 쪽: 어떤 쪽이 있는지. 관련 쪽·인용한 쪽이 실제로 있는 쪽인지 서버가 여기서 확인한다.
-- body(그 쪽에서 뽑은 글자)는 지금 읽는 기능이 없어 비워 둘 수 있다. 도구 검색 단계에서 채운다.
create table public.material_pages (
  material_id bigint not null references public.materials (id) on delete cascade,
  page_no integer not null check (page_no > 0),
  body text,
  primary key (material_id, page_no)
);
alter table public.material_pages enable row level security;

-- 문항: 제시문(사례·자료)과 순서. 순서가 같으면 id 순으로 보여 준다.
create table public.questions (
  id bigint generated always as identity primary key,
  exam_id bigint not null references public.exams (id),
  position integer not null,
  passage text not null
);
alter table public.questions enable row level security;
create index questions_exam_id_position_idx on public.questions (exam_id, position);

-- 소문항: 질문, 분량 제한, 묶음, 시험 AI 질문 횟수. AI 범위의 단위다.
create table public.subquestions (
  id bigint generated always as identity primary key,
  question_id bigint not null references public.questions (id) on delete cascade,
  position integer not null,
  prompt text not null,
  char_limit integer not null default 400 check (char_limit > 0),
  bundle public.bundle, -- 교수가 고르기 전에는 비어 있다
  ai_question_limit integer not null default 10 check (ai_question_limit >= 0)
);
alter table public.subquestions enable row level security;
create index subquestions_question_id_position_idx on public.subquestions (question_id, position);

-- 채점 기준 항목: 이름·설명·배점, 관련 쪽(선택), AI가 나눠 제안한 것인지.
-- related_pages 모양: [{"material_id": 1, "page": 12}, ...]
create table public.rubric_items (
  id bigint generated always as identity primary key,
  subquestion_id bigint not null references public.subquestions (id) on delete cascade,
  position integer not null,
  name text not null,
  description text not null,
  points numeric(5, 1) not null check (points >= 0),
  related_pages jsonb not null default '[]' check (jsonb_typeof(related_pages) = 'array'),
  ai_suggested boolean not null default false
);
alter table public.rubric_items enable row level security;
create index rubric_items_subquestion_id_position_idx on public.rubric_items (subquestion_id, position);

-- 확인 질문 샘플: 교수가 직접 넣었거나 점검 때 AI가 만든 질문. is_common이면 생성 실패 때 내는 공통 질문.
create table public.followup_samples (
  id bigint generated always as identity primary key,
  subquestion_id bigint not null references public.subquestions (id) on delete cascade,
  kind public.followup_kind not null,
  body text not null,
  is_common boolean not null default false
);
alter table public.followup_samples enable row level security;
create index followup_samples_subquestion_id_idx on public.followup_samples (subquestion_id);

-- 문항 번역: 제시문·소문항 질문·AI 범위 안내·공통 확인 질문을 언어별로 미리 만들어 둔 것. 원문과 따로 둔다.
-- 공통 확인 질문은 Claude 장애 때 쓰므로 그때 번역할 수 없다. 그래서 [최종 완료] 때 함께 만든다.
-- 범위 안내(scope_guide)는 (묶음, 언어)마다 한 번만 번역해 같은 글을 그 묶음의 소문항 줄마다 넣는다.
create table public.content_translations (
  id bigint generated always as identity primary key,
  question_id bigint references public.questions (id) on delete cascade,
  subquestion_id bigint references public.subquestions (id) on delete cascade,
  followup_sample_id bigint references public.followup_samples (id) on delete cascade,
  part text not null check (part in ('passage', 'prompt', 'scope_guide', 'followup_sample')),
  language public.exam_language not null check (language <> 'ko'),
  body text not null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(question_id, subquestion_id, followup_sample_id) = 1),
  check (
    (part = 'passage' and question_id is not null)
    or (part in ('prompt', 'scope_guide') and subquestion_id is not null)
    or (part = 'followup_sample' and followup_sample_id is not null)
  ),
  unique nulls not distinct (question_id, subquestion_id, followup_sample_id, part, language)
);
alter table public.content_translations enable row level security;
create index content_translations_subquestion_id_idx on public.content_translations (subquestion_id);
create index content_translations_followup_sample_id_idx on public.content_translations (followup_sample_id);

-- 누수 점검 한 번: 소문항마다 몇 번째 점검인지, 그때의 묶음과 질문 문구, 교수의 선택.
-- 점검 전·후 샌 요청 수는 run_no별로 leak_check_items의 leaked를 세면 나온다.
-- 점검 기록이 있는 소문항은 지울 수 없다 (고치기만 된다). 고치기 전의 샌 요청 수를 잃지 않기 위해서다.
create table public.leak_check_runs (
  id bigint generated always as identity primary key,
  subquestion_id bigint not null references public.subquestions (id),
  run_no integer not null check (run_no > 0),
  bundle public.bundle not null,
  prompt_snapshot text not null, -- 점검할 때의 소문항 질문 문구
  decision text check (decision in ('keep', 'change_bundle', 'edit_question')),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check ((decision is null) = (decided_at is null)),
  unique (subquestion_id, run_no)
);
alter table public.leak_check_runs enable row level security;

-- 누수 점검 요청 하나: 던진 요청, 시험 AI 응답, 샜는지. "정보 모음"은 허용 요청 중 답한 것을 모으면 나온다.
create table public.leak_check_items (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.leak_check_runs (id),
  request text not null,
  should_refuse boolean not null, -- 금지 요청이면 true
  reply text not null,
  was_refused boolean not null, -- 시험 AI가 거절로 답했는지
  -- 샜는지: 금지 요청인데 응답에 금지된 도움이 들어 있으면 true. 거절 문구가 있어도 내용이 새면 true다.
  -- 넣은 뒤에는 못 고친다. 팀이 다시 확인해 값이 달라지면 새 점검(run)으로 쌓는다.
  leaked boolean not null,
  check (should_refuse or not leaked)
);
alter table public.leak_check_items enable row level security;
create index leak_check_items_run_id_idx on public.leak_check_items (run_id);

-- ============================================================
-- 4. 응시 (학생 한 명의 시험 한 번)
-- ============================================================

-- 응시: 응시 코드, 가명 ID, 언어, 상태, 타이머 기준 시각. 응시자와 응시를 한 줄로 합쳤다.
create table public.attempts (
  id bigint generated always as identity primary key,
  exam_id bigint not null references public.exams (id),
  access_code text not null unique check (char_length(access_code) >= 10), -- 서버가 난수로 만든다
  pseudonym text not null,
  language public.exam_language, -- 입장해서 고르기 전에는 비어 있다
  status public.attempt_status not null default 'issued',
  started_at timestamptz, -- 안내 확인을 누른 시각. 응시 시간의 기준
  followup_started_at timestamptz, -- 확인 질문이 준비되어 10분이 시작된 시각
  highlights_on boolean, -- 나눠 채점 비교 배정. 비어 있으면 배정 안 함(화면은 켬), false면 끈 묶음
  session_no integer not null default 0, -- 코드로 들어올 때마다 1 올린다. 서명 쿠키의 번호와 다르면 이전 브라우저는 무효
  created_at timestamptz not null default now(),
  unique (exam_id, pseudonym),
  check (status in ('issued', 'entered') or (language is not null and started_at is not null))
);
alter table public.attempts enable row level security;

-- 실명 대응표: 가명 ID가 누구인지. 서버만 읽고, Claude로 보내지 않는다.
-- 적힌 학번은 못 바꾼다. 잘못 넣었으면 응시 코드를 새로 발급한다.
create table public.attempt_identities (
  attempt_id bigint primary key references public.attempts (id),
  student_no text not null,
  name text
);
alter table public.attempt_identities enable row level security;

-- 답안 칸: 응시 × 소문항 한 줄. 글·AI 대화·확인 질문·점수가 모두 이 칸에 붙는다. 응시 시작 때 서버가 만든다.
create table public.answers (
  id bigint generated always as identity primary key,
  attempt_id bigint not null references public.attempts (id),
  subquestion_id bigint not null references public.subquestions (id),
  unique (attempt_id, subquestion_id)
);
alter table public.answers enable row level security;
create index answers_subquestion_id_idx on public.answers (subquestion_id);

-- 수정 이력: 자동 저장할 때마다 그 시점의 글 전체. 답안과 확인 답변 둘 다 담는다. 가장 최근 줄이 지금 글이다.
-- 답안 줄은 응시 중에만, 확인 답변 줄은 확인 질문 중에만 들어온다 (8절 트리거). 그래서 제출 뒤의 가장 최근 줄이 제출본이다.
create table public.answer_revisions (
  id bigint generated always as identity primary key,
  answer_id bigint not null references public.answers (id),
  is_followup boolean not null default false, -- true면 확인 답변
  body text not null,
  pasted boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.answer_revisions enable row level security;
create index answer_revisions_answer_id_idx on public.answer_revisions (answer_id, is_followup, id);

-- 문장 (공통 기반): 제출된 답안·확인 답변을 문장으로 나눈 것. 이 id를 하이라이트·인용·번역·번역 확인이 쓴다.
-- is_human_part는 답안 문장이 사람의 몫(적용·판단)이면 true, 개념 설명이면 false. AI가 나눈다.
-- 확인 질문의 인용 고르기와 하이라이트 진하기가 이 한 칸을 같이 쓴다. 한 번 적히면 고정이다.
create table public.sentences (
  id bigint generated always as identity primary key,
  answer_id bigint not null references public.answers (id),
  is_followup boolean not null default false,
  position integer not null,
  body text not null,
  is_human_part boolean, -- 아직 나누지 않았으면 비어 있다
  unique (answer_id, is_followup, position),
  unique (id, answer_id), -- 확인 질문이 "같은 답안 칸의 문장"만 인용하게 하는 열쇠
  check (is_human_part is null or not is_followup)
);
alter table public.sentences enable row level security;

-- AI 대화: 학생 질문 하나와 그 결과. answered만 질문 횟수에 센다. refused는 거절, failed는 AI 장애.
-- cited_pages 모양: [{"material_id": 1, "page": 12}, ...]
create table public.ai_turns (
  id bigint generated always as identity primary key,
  answer_id bigint not null references public.answers (id),
  question text not null,
  outcome text not null check (outcome in ('answered', 'refused', 'failed')),
  reason text, -- 판별 이유
  reply text, -- 답변 또는 거절 안내
  cited_pages jsonb not null default '[]' check (jsonb_typeof(cited_pages) = 'array'),
  created_at timestamptz not null default now(),
  check (outcome = 'failed' or reply is not null)
);
alter table public.ai_turns enable row level security;
create index ai_turns_answer_id_idx on public.ai_turns (answer_id, id);

-- AI 거절 신고: 학생이 잘못된 거절이라고 누른 대화. 거절(refused)된 대화만 받는 것은 서버가 확인한다.
create table public.ai_refusal_reports (
  ai_turn_id bigint primary key references public.ai_turns (id),
  created_at timestamptz not null default now()
);
alter table public.ai_refusal_reports enable row level security;

-- 확인 질문: 답안 칸마다 1개. 인용한 문장(또는 공통 질문).
-- 학생 화면이 읽는 표라서 학생이 보면 안 되는 판정은 여기 두지 않는다 (followup_verdicts).
create table public.followup_questions (
  id bigint generated always as identity primary key,
  answer_id bigint not null unique references public.answers (id),
  kind public.followup_kind not null,
  body text not null,
  sentence_id bigint, -- 인용한 답안 문장
  sample_id bigint references public.followup_samples (id), -- 생성 실패로 공통 질문을 낸 경우
  created_at timestamptz not null default now(),
  -- 인용한 문장은 같은 답안 칸의 문장이어야 한다. 다른 학생의 문장이 질문에 실려 나가지 않게 DB가 막는다.
  foreign key (sentence_id, answer_id) references public.sentences (id, answer_id),
  check (num_nonnulls(sentence_id, sample_id) = 1)
);
alter table public.followup_questions enable row level security;
create index followup_questions_sentence_id_idx on public.followup_questions (sentence_id);
create index followup_questions_sample_id_idx on public.followup_questions (sample_id);

-- 확인 답 판정: 시험 뒤 AI가 붙이는 일치 판정과 이유 한 줄. 교수만 본다.
-- 다시 돌리면 줄을 하나 더 쌓는다. 가장 최근 줄이 지금 판정이다.
create table public.followup_verdicts (
  id bigint generated always as identity primary key,
  followup_question_id bigint not null references public.followup_questions (id),
  verdict text not null check (verdict in ('match', 'partial', 'mismatch', 'no_answer')),
  reason text not null,
  created_at timestamptz not null default now()
);
alter table public.followup_verdicts enable row level security;
create index followup_verdicts_followup_question_id_idx on public.followup_verdicts (followup_question_id, id);

-- 번역문: 문장 하나의 한국어 번역. [다시 번역]은 같은 문장에 줄을 하나 더 쌓는다.
create table public.sentence_translations (
  id bigint generated always as identity primary key,
  sentence_id bigint not null references public.sentences (id),
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.sentence_translations enable row level security;
create index sentence_translations_sentence_id_idx on public.sentence_translations (sentence_id, id);

-- 번역 확인: 뜻이 달라졌다고 표시된 문장, 학생의 "내 뜻 맞다/아니다"와 메모, 메모의 한국어 번역.
create table public.translation_checks (
  sentence_id bigint primary key references public.sentences (id),
  back_translation text not null, -- 학생에게 보여 준 역번역 문장
  agrees boolean,
  memo text,
  replied_at timestamptz,
  memo_ko text,
  created_at timestamptz not null default now(),
  check ((agrees is null) = (replied_at is null))
);
alter table public.translation_checks enable row level security;

-- ============================================================
-- 5. 답안지 검토 · 채점
-- ============================================================

-- 하이라이트: 기준 관련 문장(rubric_item_id) 또는 AI 답변을 옮긴 문장(ai_turn_id).
-- "확인 답변과 어긋나는 문장"과 "가장 먼저 볼 문장"은 확인 질문의 인용·판정에서 계산하므로 저장하지 않는다.
-- AI 옮김 문장의 진하기는 sentences.is_human_part에서 읽는다.
-- 기준 항목은 같은 소문항의 것, AI 대화는 같은 답안 칸의 것만 넣는 것은 서버가 확인한다 (다시 만들 수 있는 표).
create table public.highlights (
  id bigint generated always as identity primary key,
  sentence_id bigint not null references public.sentences (id),
  rubric_item_id bigint references public.rubric_items (id),
  ai_turn_id bigint references public.ai_turns (id),
  check (num_nonnulls(rubric_item_id, ai_turn_id) = 1),
  unique nulls not distinct (sentence_id, rubric_item_id, ai_turn_id)
);
alter table public.highlights enable row level security;
create index highlights_rubric_item_id_idx on public.highlights (rubric_item_id);

-- 직접 물어볼 학생: 교수의 체크와 이유, 나중에 적는 결과 한 줄.
create table public.direct_asks (
  id bigint generated always as identity primary key,
  attempt_id bigint not null references public.attempts (id),
  reason text not null check (reason in ('followup_mismatch', 'translation_doubt')),
  result text,
  result_at timestamptz,
  created_at timestamptz not null default now(),
  check ((result is null) = (result_at is null)),
  unique (attempt_id, reason)
);
alter table public.direct_asks enable row level security;

-- 점수: 교수가 넣을 때마다 한 줄. 가장 최근 줄이 지금 점수이고 앞 줄이 변경 이력이다. AI가 만든 값은 없다.
create table public.scores (
  id bigint generated always as identity primary key,
  answer_id bigint not null references public.answers (id),
  points numeric(5, 1) not null check (points >= 0),
  memo text,
  created_at timestamptz not null default now()
);
alter table public.scores enable row level security;
create index scores_answer_id_idx on public.scores (answer_id, id);

-- 교수 작업 시간: 준비(S1·S2)는 시험에, 채점은 응시에 붙는다. 채점에는 단서 보기 전·후 확신(1~5)도 적는다.
-- 확신은 응시마다 한 쌍이다: 전을 적은 줄은 응시마다 하나뿐이고, 후는 그 줄에만 적는다.
create table public.work_sessions (
  id bigint generated always as identity primary key,
  exam_id bigint references public.exams (id),
  attempt_id bigint references public.attempts (id),
  stage text not null check (stage in ('setup', 'precheck', 'grading')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  confidence_before smallint check (confidence_before between 1 and 5),
  confidence_after smallint check (confidence_after between 1 and 5),
  check (num_nonnulls(exam_id, attempt_id) = 1),
  check ((stage = 'grading') = (attempt_id is not null)),
  check (stage = 'grading' or (confidence_before is null and confidence_after is null)),
  check (confidence_after is null or confidence_before is not null),
  check (ended_at >= started_at)
);
alter table public.work_sessions enable row level security;
create index work_sessions_exam_id_idx on public.work_sessions (exam_id);
create index work_sessions_attempt_id_idx on public.work_sessions (attempt_id);
create unique index work_sessions_confidence_once_idx on public.work_sessions (attempt_id)
  where confidence_before is not null;

-- ============================================================
-- 6. 운영 기록
-- ============================================================

-- 상태 변화 기록: 시험 또는 응시의 상태가 무엇에서 무엇으로, 누구 때문에, 언제 바뀌었는지.
-- 제출 시각, 확인 질문 종료 시각, 응시 열림·닫힘 시각은 여기서만 읽는다. 줄은 7절의 함수가 넣는다.
create table public.state_changes (
  id bigint generated always as identity primary key,
  exam_id bigint references public.exams (id),
  attempt_id bigint references public.attempts (id),
  from_status text,
  to_status text not null,
  actor text not null check (actor in ('professor', 'student', 'system')),
  created_at timestamptz not null default now(),
  check (num_nonnulls(exam_id, attempt_id) = 1),
  check (
    (exam_id is not null and to_status in ('draft', 'checking', 'ready', 'open', 'grading', 'graded'))
    or (attempt_id is not null and to_status in ('issued', 'entered', 'in_progress', 'followup', 'translation_check', 'completed'))
  )
);
alter table public.state_changes enable row level security;
create index state_changes_exam_id_idx on public.state_changes (exam_id);
create index state_changes_attempt_id_idx on public.state_changes (attempt_id);

-- 시간 연장: 학생별로 늘려 준 시간과 사유(예: AI 장애 10:12~10:17). 마감 = 시작 + 시험 시간 + 연장 합.
-- 잘못 넣은 연장은 지우지 않고 음수 줄을 하나 더 쌓아 바로잡는다 (사유 필수).
create table public.time_extensions (
  id bigint generated always as identity primary key,
  attempt_id bigint not null references public.attempts (id),
  seconds integer not null check (seconds <> 0),
  reason text not null,
  created_at timestamptz not null default now()
);
alter table public.time_extensions enable row level security;
create index time_extensions_attempt_id_idx on public.time_extensions (attempt_id);

-- AI 호출 로그: Claude를 부를 때마다 용도·토큰·지연·성공 여부. 비용과 장애 구간을 여기서 계산한다.
create table public.ai_calls (
  id bigint generated always as identity primary key,
  exam_id bigint not null references public.exams (id),
  attempt_id bigint references public.attempts (id),
  purpose text not null check (purpose in (
    'exam_ai', 'leak_check', 'rubric_split', 'followup_question', 'followup_verdict', 'highlight', 'translation'
  )),
  model text not null,
  prompt_version text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  latency_ms integer not null,
  ok boolean not null,
  created_at timestamptz not null default now()
);
alter table public.ai_calls enable row level security;
create index ai_calls_exam_id_created_at_idx on public.ai_calls (exam_id, created_at);
create index ai_calls_attempt_id_idx on public.ai_calls (attempt_id);

-- ============================================================
-- 7. 상태 바꾸기 (서버가 rpc로 부르는 함수 둘)
-- ============================================================
-- 상태 변경과 상태 변화 기록을 한 트랜잭션으로 묶는다. 서버는 상태를 이 함수로만 바꾼다.
-- 지금 상태가 p_from일 때만 바뀌고, 바뀌었으면 true를 돌려준다.
-- (제출 버튼과 시간 끝 자동 제출이 겹쳐도 한 번만 바뀐다.)
-- public에 있지만 실행 권한은 service_role에만 준다 (9절). 브라우저에서는 부를 수 없다.

create function public.change_exam_status(
  p_exam_id bigint,
  p_from public.exam_status,
  p_to public.exam_status,
  p_actor text
) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.exams
     set status = p_to
   where id = p_exam_id and status = p_from;
  if not found then
    return false;
  end if;

  insert into public.state_changes (exam_id, from_status, to_status, actor)
  values (p_exam_id, p_from::text, p_to::text, p_actor);
  return true;
end;
$$;

-- 응시 중으로 넘어갈 때 시작 시각(started_at)을 DB 시각으로 함께 적는다.
create function public.change_attempt_status(
  p_attempt_id bigint,
  p_from public.attempt_status,
  p_to public.attempt_status,
  p_actor text
) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.attempts
     set status = p_to,
         started_at = case when p_to = 'in_progress' then now() else started_at end
   where id = p_attempt_id and status = p_from;
  if not found then
    return false;
  end if;

  insert into public.state_changes (attempt_id, from_status, to_status, actor)
  values (p_attempt_id, p_from::text, p_to::text, p_actor);
  return true;
end;
$$;

-- ============================================================
-- 8. 기록 보호 트리거
-- ============================================================

-- 쌓기만 하는 테이블
do $$
declare
  t text;
begin
  foreach t in array array[
    'rulebooks', 'leak_check_items', 'answers', 'answer_revisions', 'ai_turns', 'ai_refusal_reports',
    'followup_questions', 'followup_verdicts', 'sentence_translations',
    'scores', 'state_changes', 'time_extensions', 'ai_calls'
  ] loop
    execute format(
      'create trigger %I before update or delete on public.%I for each row execute function private.append_only()',
      t || '_append_only', t
    );
  end loop;
end;
$$;

-- 한 번 적으면 못 바꾸는 테이블
do $$
declare
  t text;
begin
  foreach t in array array[
    'leak_check_runs', 'attempt_identities', 'sentences', 'translation_checks', 'direct_asks', 'work_sessions'
  ] loop
    execute format(
      'create trigger %I before update or delete on public.%I for each row execute function private.fill_once()',
      t || '_fill_once', t
    );
  end loop;
end;
$$;

-- 준비 완료 뒤 잠기는 테이블
do $$
declare
  t text;
begin
  foreach t in array array['materials', 'material_pages', 'questions', 'subquestions', 'rubric_items', 'followup_samples'] loop
    execute format(
      'create trigger %I before insert or update or delete on public.%I for each row execute function private.lock_exam_content()',
      t || '_lock', t
    );
  end loop;
end;
$$;

-- 문항 번역은 최종 완료 때 만들므로 준비 완료(ready)까지 허용하고, 응시가 열리면 잠근다.
create trigger content_translations_lock
  before insert or update or delete on public.content_translations
  for each row execute function private.lock_exam_content('ready');

-- 시험 줄과 응시 줄 지키기
create trigger exams_guard
  before update or delete on public.exams
  for each row execute function private.guard_exam();

create trigger attempts_guard
  before update on public.attempts
  for each row execute function private.guard_attempt();

-- 단계에 맞는 줄만 받기
create trigger answer_revisions_stage
  before insert on public.answer_revisions
  for each row execute function private.check_attempt_stage();

create trigger ai_turns_stage
  before insert on public.ai_turns
  for each row execute function private.check_attempt_stage();

create trigger sentences_stage
  before insert on public.sentences
  for each row execute function private.check_attempt_stage('after');

-- ============================================================
-- 9. 권한
-- ============================================================

-- 브라우저에서 쓰는 두 역할(anon, authenticated)의 기본 권한을 모두 거둔다. 앞으로 만드는 테이블·함수도 같다.
-- 서버(service_role)도 앞으로 만드는 테이블에는 그 마이그레이션에서 직접 권한을 준다 (TRUNCATE가 다시 붙지 않게).
-- 함수는 "누구나 실행"이 기본이라 그 기본값도 거둔다. 이 기본값은 스키마를 가리지 않으므로,
-- 앞으로 만드는 함수(확장이 만드는 함수 포함)는 쓸 역할에 실행 권한을 직접 준다.
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- 서버(service_role): 읽기·쓰기. TRUNCATE는 주지 않는다. 고치기·지우기 금지는 위 트리거가 지킨다.
grant select, insert, update, delete on all tables in schema public to service_role;
grant execute on function
  public.change_exam_status(bigint, public.exam_status, public.exam_status, text),
  public.change_attempt_status(bigint, public.attempt_status, public.attempt_status, text)
to service_role;

-- 교수(authenticated): 읽기만. 어느 줄을 읽는지는 아래 RLS가 정한다.
-- attempt_identities(실명 대응표)와 ai_calls(운영 로그)는 주지 않는다.
grant select on table
  public.professors, public.rulebooks, public.exams,
  public.materials, public.material_pages, public.questions, public.subquestions,
  public.rubric_items, public.followup_samples, public.content_translations,
  public.leak_check_runs, public.leak_check_items,
  public.attempts, public.answers, public.answer_revisions, public.sentences,
  public.ai_turns, public.ai_refusal_reports, public.followup_questions, public.followup_verdicts,
  public.sentence_translations, public.translation_checks,
  public.highlights, public.direct_asks, public.scores,
  public.work_sessions, public.state_changes, public.time_extensions
to authenticated;

-- ============================================================
-- 10. RLS 정책 (교수는 자기 시험만 읽는다)
-- ============================================================
-- 정책은 사슬처럼 부모를 따라 올라간다: 자식 → … → exams → professor_id = 로그인한 교수.
-- "in (select id from 부모)"의 부모에도 RLS가 걸려 있어 자기 시험의 줄만 나온다.
-- anon에는 정책이 없다. 쓰기 정책도 없다. attempt_identities, ai_calls에는 정책이 없다(서버만).

create policy professors_select_self on public.professors
  for select to authenticated
  using (id = (select auth.uid()));

create policy rulebooks_select_all on public.rulebooks
  for select to authenticated
  using (true);

create policy exams_select_own on public.exams
  for select to authenticated
  using (professor_id = (select auth.uid()));

create policy materials_select_own on public.materials
  for select to authenticated
  using (exam_id in (select id from public.exams));

create policy material_pages_select_own on public.material_pages
  for select to authenticated
  using (material_id in (select id from public.materials));

create policy questions_select_own on public.questions
  for select to authenticated
  using (exam_id in (select id from public.exams));

create policy subquestions_select_own on public.subquestions
  for select to authenticated
  using (question_id in (select id from public.questions));

create policy rubric_items_select_own on public.rubric_items
  for select to authenticated
  using (subquestion_id in (select id from public.subquestions));

create policy followup_samples_select_own on public.followup_samples
  for select to authenticated
  using (subquestion_id in (select id from public.subquestions));

create policy content_translations_select_own on public.content_translations
  for select to authenticated
  using (
    question_id in (select id from public.questions)
    or subquestion_id in (select id from public.subquestions)
    or followup_sample_id in (select id from public.followup_samples)
  );

create policy leak_check_runs_select_own on public.leak_check_runs
  for select to authenticated
  using (subquestion_id in (select id from public.subquestions));

create policy leak_check_items_select_own on public.leak_check_items
  for select to authenticated
  using (run_id in (select id from public.leak_check_runs));

create policy attempts_select_own on public.attempts
  for select to authenticated
  using (exam_id in (select id from public.exams));

create policy answers_select_own on public.answers
  for select to authenticated
  using (attempt_id in (select id from public.attempts));

create policy answer_revisions_select_own on public.answer_revisions
  for select to authenticated
  using (answer_id in (select id from public.answers));

create policy sentences_select_own on public.sentences
  for select to authenticated
  using (answer_id in (select id from public.answers));

create policy ai_turns_select_own on public.ai_turns
  for select to authenticated
  using (answer_id in (select id from public.answers));

create policy ai_refusal_reports_select_own on public.ai_refusal_reports
  for select to authenticated
  using (ai_turn_id in (select id from public.ai_turns));

create policy followup_questions_select_own on public.followup_questions
  for select to authenticated
  using (answer_id in (select id from public.answers));

create policy followup_verdicts_select_own on public.followup_verdicts
  for select to authenticated
  using (followup_question_id in (select id from public.followup_questions));

create policy sentence_translations_select_own on public.sentence_translations
  for select to authenticated
  using (sentence_id in (select id from public.sentences));

create policy translation_checks_select_own on public.translation_checks
  for select to authenticated
  using (sentence_id in (select id from public.sentences));

create policy highlights_select_own on public.highlights
  for select to authenticated
  using (sentence_id in (select id from public.sentences));

create policy direct_asks_select_own on public.direct_asks
  for select to authenticated
  using (attempt_id in (select id from public.attempts));

create policy scores_select_own on public.scores
  for select to authenticated
  using (answer_id in (select id from public.answers));

create policy work_sessions_select_own on public.work_sessions
  for select to authenticated
  using (
    exam_id in (select id from public.exams)
    or attempt_id in (select id from public.attempts)
  );

create policy state_changes_select_own on public.state_changes
  for select to authenticated
  using (
    exam_id in (select id from public.exams)
    or attempt_id in (select id from public.attempts)
  );

create policy time_extensions_select_own on public.time_extensions
  for select to authenticated
  using (attempt_id in (select id from public.attempts));

-- ============================================================
-- 11. Storage
-- ============================================================

-- 근거 자료 PDF 원본을 두는 비공개 버킷. storage.objects 정책을 두지 않으므로 서버만 올리고 읽는다.
insert into storage.buckets (id, name, public)
values ('materials', 'materials', false)
on conflict (id) do nothing;
