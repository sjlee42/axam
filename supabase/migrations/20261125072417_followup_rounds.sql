-- 확인 질문을 시험 전체 3회로 (11.25). 답안 칸마다 1개(10분) → 응시마다 회차 1~3, 회차마다 5분.
-- 기준: 앱 src/lib/student/followup-core.ts, src/lib/rules.ts (FOLLOWUP_ROUNDS, FOLLOWUP_ROUND_MINUTES)
--
-- 더하기만 한다. 예전 표(followup_questions 칸마다 1개, followup_verdicts 질문마다 판정)는 그대로 두고 읽기만 한다.
--   followup_questions.answer_id의 unique를 풀면 같은 칸을 두 번 인용할 수 있지만, 그 표를 칸 하나에 한 줄로 읽는
--   배포된 코드(답안 칸 → 확인 질문 끼워 읽기)가 바로 깨진다. 그래서 회차는 새 표에 둔다.
--
-- 1) followup_rounds: 응시의 회차 하나 = 인용한 답안 칸·문장(또는 공통 질문), 질문, 질문이 들어간 시각.
--    회차의 5분은 created_at부터다. 질문을 만드는 동안은 시간에 넣지 않는다. 2·3회차는 같은 칸·같은 문장을 다시 인용할 수 있다.
--    attempts로 가는 외래 키는 두지 않는다: (answer_id, attempt_id)가 같은 응시의 칸이어야 하는 것은 answers로 막고,
--    attempts → answers 끼워 읽기에 두 번째 길(이 표를 거치는 길)이 생기지 않게 한다.
-- 2) followup_round_submits: 회차를 낸 시각 (학생이 [이 답 내기], 또는 5분이 끝나 서버가 냄). 한 회차에 한 줄.
-- 3) answer_revisions·sentences에 followup_round_id: 확인 답 줄과 그 문장이 어느 회차의 답인지.
--    확인 답 문장의 번호(position)는 칸 안에서 회차 순으로 이어 붙인다 (unique (answer_id, is_followup, position)는 그대로).
-- 4) 마감 규칙(check_attempt_stage): 회차 확인 답 줄은 그 회차 시각 + 5분 + 15초까지, 낸 회차는 받지 않는다.
--    회차 없는 확인 답 줄(예전 흐름)은 지금처럼 확인 질문 시작 + 10분. 나머지는 20261119064046 그대로.
-- 5) 회차 단계 규칙: 확인 질문 중에만, 1회차는 확인 질문 시작(followup_started_at) 전에, k회차는 k-1회차를 낸 뒤에만.
-- 6) followup_attempt_verdicts: 응시 하나의 3회 문답 전체에 대한 판정 한 줄 + 어긋난 회차 번호. 다시 돌리면 줄을 쌓는다.
-- 7) 권한: 서버(service_role) 읽기·쓰기, 교수(authenticated)는 자기 시험의 줄 읽기.

-- ============================================================
-- 1. 회차
-- ============================================================

alter table public.answers add constraint answers_id_attempt_id_key unique (id, attempt_id);

create table public.followup_rounds (
  id bigint generated always as identity primary key,
  attempt_id bigint not null,
  round smallint not null check (round between 1 and 3),
  answer_id bigint not null, -- 인용한 답안 칸 (공통 질문이면 그 질문의 소문항 칸)
  kind public.followup_kind not null,
  body text not null,
  sentence_id bigint, -- 인용한 답안 문장
  sample_id bigint references public.followup_samples (id), -- 생성 실패로 공통 질문을 낸 경우
  created_at timestamptz not null default now(), -- 이 회차 5분의 시작
  unique (attempt_id, round),
  unique (id, answer_id), -- 확인 답 줄이 "같은 답안 칸의 회차"만 가리키게 하는 열쇠
  foreign key (answer_id, attempt_id) references public.answers (id, attempt_id),
  -- 인용한 문장은 같은 답안 칸의 문장이어야 한다. 다른 학생의 문장이 질문에 실려 나가지 않게 DB가 막는다.
  foreign key (sentence_id, answer_id) references public.sentences (id, answer_id),
  check (num_nonnulls(sentence_id, sample_id) = 1)
);
alter table public.followup_rounds enable row level security;
create index followup_rounds_answer_id_idx on public.followup_rounds (answer_id);
create index followup_rounds_sentence_id_idx on public.followup_rounds (sentence_id);
create index followup_rounds_sample_id_idx on public.followup_rounds (sample_id);

create trigger followup_rounds_append_only
  before update or delete on public.followup_rounds
  for each row execute function private.append_only();

create function private.check_followup_round_stage() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
  v_started timestamptz;
begin
  select a.status, a.followup_started_at into v_status, v_started
    from public.attempts as a
   where a.id = new.attempt_id
     for share of a;
  if v_status is distinct from 'followup' then
    raise exception 'wrong stage: followup round is not allowed (attempt %)', v_status;
  end if;
  if new.round = 1 then
    if v_started is not null then
      raise exception 'wrong stage: followup round is not allowed (round 1 after start %)', v_started;
    end if;
  elsif not exists (
    select 1
      from public.followup_rounds as q
      join public.followup_round_submits as r on r.round_id = q.id
     where q.attempt_id = new.attempt_id and q.round = new.round - 1
  ) then
    raise exception 'wrong stage: followup round is not allowed (round % before round % is submitted)', new.round, new.round - 1;
  end if;
  return new;
end;
$$;

-- ============================================================
-- 2. 회차를 낸 시각
-- ============================================================

create table public.followup_round_submits (
  round_id bigint primary key references public.followup_rounds (id),
  submitted_at timestamptz not null default now()
);
alter table public.followup_round_submits enable row level security;

create trigger followup_round_submits_append_only
  before update or delete on public.followup_round_submits
  for each row execute function private.append_only();

create function private.check_followup_round_submit() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
begin
  select a.status into v_status
    from public.followup_rounds as q
    join public.attempts as a on a.id = q.attempt_id
   where q.id = new.round_id
     for share of a;
  if v_status is distinct from 'followup' then
    raise exception 'wrong stage: followup round submit is not allowed (attempt %)', v_status;
  end if;
  return new;
end;
$$;

create trigger followup_round_submits_stage
  before insert on public.followup_round_submits
  for each row execute function private.check_followup_round_submit();

-- 회차 줄의 단계 규칙은 낸 회차 표가 생긴 뒤에 붙인다 (함수가 그 표를 읽는다)
create trigger followup_rounds_stage
  before insert on public.followup_rounds
  for each row execute function private.check_followup_round_stage();

-- ============================================================
-- 3. 확인 답 줄과 문장의 회차
-- ============================================================

alter table public.answer_revisions
  add column followup_round_id bigint,
  add constraint answer_revisions_followup_round_fkey foreign key (followup_round_id, answer_id) references public.followup_rounds (id, answer_id),
  add constraint answer_revisions_followup_round_check check (followup_round_id is null or is_followup);
create index answer_revisions_followup_round_id_idx on public.answer_revisions (followup_round_id, id) where followup_round_id is not null;

alter table public.sentences
  add column followup_round_id bigint,
  add constraint sentences_followup_round_fkey foreign key (followup_round_id, answer_id) references public.followup_rounds (id, answer_id),
  add constraint sentences_followup_round_check check (followup_round_id is null or is_followup);
create index sentences_followup_round_id_idx on public.sentences (followup_round_id) where followup_round_id is not null;

-- ============================================================
-- 4. 마감 규칙 (20261119064046의 함수에 회차 마감만 더함)
-- ============================================================

create or replace function private.check_attempt_stage() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_attempt public.attempts%rowtype;
  v_stage public.attempt_status;
  v_ok boolean;
  v_limit integer;
  v_deadline timestamptz;
  v_round_id bigint;
begin
  -- 확인 답변 줄이면 기준 단계가 '확인 질문 중', 아니면 '응시 중'. (ai_turns에는 is_followup 칸이 없어 '응시 중')
  if coalesce((to_jsonb(new) ->> 'is_followup')::boolean, false) then
    v_stage := 'followup'::public.attempt_status;
  else
    v_stage := 'in_progress'::public.attempt_status;
  end if;
  v_round_id := (to_jsonb(new) ->> 'followup_round_id')::bigint;

  select a.* into v_attempt
  from public.attempts as a
  where a.id = (select w.attempt_id from public.answers as w where w.id = new.answer_id)
  for share of a;

  if tg_argv[0] = 'after' then
    v_ok := v_attempt.status > v_stage;
  else
    v_ok := v_attempt.status = v_stage;
  end if;

  if v_ok is not true then
    raise exception 'wrong stage: insert on %.% is not allowed (attempt status %)', tg_table_schema, tg_table_name, v_attempt.status;
  end if;

  -- 마감: 답안 줄·확인 답변 줄·AI 대화 줄
  if tg_argv[0] is distinct from 'after' then
    if v_stage = 'in_progress' then
      select v_attempt.started_at
             + make_interval(mins => e.duration_minutes)
             + make_interval(secs => coalesce(
                 (select sum(x.seconds) from public.time_extensions as x where x.attempt_id = v_attempt.id), 0))
        into v_deadline
      from public.exams as e
      where e.id = v_attempt.exam_id;
    elsif v_round_id is not null then
      -- 회차 확인 답: 그 회차 시각 + 5분. 이미 낸 회차는 받지 않는다.
      if exists (select 1 from public.followup_round_submits as r where r.round_id = v_round_id) then
        raise exception 'past deadline: insert on %.% is not allowed (followup round % is submitted)', tg_table_schema, tg_table_name, v_round_id;
      end if;
      select q.created_at + interval '5 minutes' into v_deadline from public.followup_rounds as q where q.id = v_round_id;
    else
      v_deadline := v_attempt.followup_started_at + interval '10 minutes';
    end if;

    if v_deadline is null then
      raise exception 'past deadline: insert on %.% is not allowed (timer not started)', tg_table_schema, tg_table_name;
    end if;
    if now() > v_deadline + interval '15 seconds' then
      raise exception 'past deadline: insert on %.% is not allowed (deadline %)', tg_table_schema, tg_table_name, v_deadline;
    end if;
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
-- 5. 응시 하나의 판정
-- ============================================================

create table public.followup_attempt_verdicts (
  id bigint generated always as identity primary key,
  attempt_id bigint not null references public.attempts (id),
  verdict text not null check (verdict in ('match', 'partial', 'mismatch', 'no_answer')),
  reason text not null,
  -- 판정이 짚은 어긋난 회차 (없으면 빈 배열). 교수 답안지가 그 회차가 인용한 문장에 물결 밑줄을 긋는다.
  mismatch_rounds smallint[] not null default '{}' check (mismatch_rounds <@ array[1, 2, 3]::smallint[]),
  created_at timestamptz not null default now()
);
alter table public.followup_attempt_verdicts enable row level security;
create index followup_attempt_verdicts_attempt_id_idx on public.followup_attempt_verdicts (attempt_id, id);

create trigger followup_attempt_verdicts_append_only
  before update or delete on public.followup_attempt_verdicts
  for each row execute function private.append_only();

-- ============================================================
-- 6. 권한
-- ============================================================

grant select, insert on table public.followup_rounds, public.followup_round_submits, public.followup_attempt_verdicts to service_role;
grant select on table public.followup_rounds, public.followup_round_submits, public.followup_attempt_verdicts to authenticated;

create policy followup_rounds_select_own on public.followup_rounds
  for select to authenticated
  using (answer_id in (select id from public.answers));

create policy followup_round_submits_select_own on public.followup_round_submits
  for select to authenticated
  using (round_id in (select id from public.followup_rounds));

create policy followup_attempt_verdicts_select_own on public.followup_attempt_verdicts
  for select to authenticated
  using (attempt_id in (select id from public.attempts));
