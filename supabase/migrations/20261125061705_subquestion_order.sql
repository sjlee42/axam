-- 소문항 순서대로 풀기 (11.25). 시범 문항 V5.2처럼 (가)를 낸 뒤에 (나)가 열려, (나)의 AI로 (가)의 답을 얻지 못하게 한다.
-- 기준: 앱 src/lib/student/sequential.ts, src/lib/student/exam-core.ts
--
-- 더하기만 한다 (칸·표·함수·트리거 추가). 이미 있는 함수와 트리거는 고치지 않는다.
--
-- 1) exams.sequential_subquestions: 켬/끔. 기본 끔이라 이미 있는 시험은 그대로다.
--    응시 열기 전(작성 중·점검 중·준비 완료)에만 바꿀 수 있다 (응시 언어 칸과 같다).
-- 2) answer_locks: 학생이 [이 소문항 내기]로 잠근 답안 칸과 낸 시각. 한 칸에 한 줄, 고치기·지우기 없음.
-- 3) current_subquestion(응시): 지금 열린 소문항 = 시험 순서(문항 순 → 소문항 순, 같으면 id 순)로 아직 잠기지 않은 첫 소문항.
--    다 잠겼으면 null. 순서대로 풀기가 꺼진 시험이어도 같은 값을 돌려준다 (쓰는 쪽이 켬/끔을 본다).
-- 4) submit_subquestion(응시, 소문항): 지금 열린 소문항일 때만 잠근다. 이미 잠긴 칸이면 아무것도 하지 않는다
--    ([이 소문항 내기]를 두 번 눌러도 한 칸만 넘어간다). 응시 줄을 잠가 저장·AI 대화 줄과 차례로 선다.
-- 5) 트리거: 순서대로 풀기 시험에서 답안 줄(확인 답변 줄은 빼고)·AI 대화 줄은 지금 열린 소문항의 칸에만 들어온다.
--    잠긴 칸, 아직 열리지 않은 칸이면 거부한다: SQLSTATE 'AX007'.
-- 6) 권한: 서버(service_role)는 잠금 표 읽기·쓰기와 두 함수 실행, 교수(authenticated)는 자기 시험의 잠금 줄 읽기.

-- ============================================================
-- 1. 켬/끔 칸
-- ============================================================

alter table public.exams add column sequential_subquestions boolean not null default false;

create function private.guard_exam_sequential() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.sequential_subquestions is distinct from old.sequential_subquestions and old.status not in ('draft', 'checking', 'ready') then
    raise exception 'exams: sequential_subquestions is fixed after status %', old.status;
  end if;
  return new;
end;
$$;

create trigger exams_guard_sequential
  before update of sequential_subquestions on public.exams
  for each row execute function private.guard_exam_sequential();

-- ============================================================
-- 2. 잠금 표
-- ============================================================

create table public.answer_locks (
  answer_id bigint primary key references public.answers (id),
  locked_at timestamptz not null default now()
);
alter table public.answer_locks enable row level security;

create trigger answer_locks_append_only
  before update or delete on public.answer_locks
  for each row execute function private.append_only();

-- ============================================================
-- 3. 지금 열린 소문항
-- ============================================================

create function public.current_subquestion(p_attempt_id bigint) returns bigint
language sql
stable
set search_path = ''
as $$
  select s.id
    from public.attempts as a
    join public.questions as q on q.exam_id = a.exam_id
    join public.subquestions as s on s.question_id = q.id
    left join public.answers as w on w.attempt_id = a.id and w.subquestion_id = s.id
    left join public.answer_locks as l on l.answer_id = w.id
   where a.id = p_attempt_id and l.answer_id is null
   order by q.position, q.id, s.position, s.id
   limit 1;
$$;

-- ============================================================
-- 4. [이 소문항 내기]
-- ============================================================
-- 돌려주는 값: 'locked' 잠갔다 (다음 소문항이 열림), 'last' 잠갔고 남은 소문항이 없다 (서버가 이어서 제출한다),
--              'already' 이미 잠긴 칸 (두 번째 누름. 아무것도 하지 않는다).
-- 거부: 순서대로 풀기가 아닌 시험, 응시 중이 아님 ('wrong stage'), 마감 + 15초 지남 ('past deadline'),
--       지금 열린 소문항이 아님 (AX007).

create function public.submit_subquestion(p_attempt_id bigint, p_subquestion_id bigint) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_attempt public.attempts%rowtype;
  v_exam public.exams%rowtype;
  v_answer_id bigint;
  v_deadline timestamptz;
begin
  -- 응시 줄을 잠근다: 같은 응시의 내기는 하나씩, 저장·AI 대화 줄의 트리거(for share)와도 차례로 선다.
  select a.* into v_attempt from public.attempts as a where a.id = p_attempt_id for no key update;
  if not found then
    raise exception 'submit_subquestion: attempt % not found', p_attempt_id;
  end if;
  select e.* into v_exam from public.exams as e where e.id = v_attempt.exam_id;
  if not v_exam.sequential_subquestions then
    raise exception 'wrong stage: exam % is not sequential', v_exam.id;
  end if;
  if v_attempt.status <> 'in_progress' then
    raise exception 'wrong stage: submit_subquestion is not allowed (attempt status %)', v_attempt.status;
  end if;

  v_deadline := v_attempt.started_at
                + make_interval(mins => v_exam.duration_minutes)
                + make_interval(secs => coalesce(
                    (select sum(x.seconds) from public.time_extensions as x where x.attempt_id = v_attempt.id), 0));
  if now() > v_deadline + interval '15 seconds' then
    raise exception 'past deadline: submit_subquestion is not allowed (deadline %)', v_deadline;
  end if;

  select w.id into v_answer_id from public.answers as w where w.attempt_id = p_attempt_id and w.subquestion_id = p_subquestion_id;
  if v_answer_id is null then
    raise exception 'subquestion closed: subquestion % has no answer in attempt %', p_subquestion_id, p_attempt_id using errcode = 'AX007';
  end if;
  if exists (select 1 from public.answer_locks as l where l.answer_id = v_answer_id) then
    return 'already';
  end if;
  if public.current_subquestion(p_attempt_id) is distinct from p_subquestion_id then
    raise exception 'subquestion closed: subquestion % is not open', p_subquestion_id using errcode = 'AX007';
  end if;

  insert into public.answer_locks (answer_id) values (v_answer_id);
  return case when public.current_subquestion(p_attempt_id) is null then 'last' else 'locked' end;
end;
$$;

-- ============================================================
-- 5. 잠긴 칸·안 열린 칸에 줄 넣기 거부
-- ============================================================
-- 트리거 이름 순서로 기존 단계 트리거(…_stage)보다 먼저 돈다. 응시 줄을 for share로 잡아 내기와 차례로 선다.

create function private.check_sequential_subquestion() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_attempt_id bigint;
  v_subquestion_id bigint;
  v_sequential boolean;
begin
  -- 확인 답변 줄은 소문항 잠금과 상관없다 (모든 칸을 낸 뒤에 쓴다)
  if coalesce((to_jsonb(new) ->> 'is_followup')::boolean, false) then
    return new;
  end if;

  select w.attempt_id, w.subquestion_id into v_attempt_id, v_subquestion_id from public.answers as w where w.id = new.answer_id;
  select e.sequential_subquestions into v_sequential
    from public.attempts as a
    join public.exams as e on e.id = a.exam_id
   where a.id = v_attempt_id
     for share of a;
  if not coalesce(v_sequential, false) then
    return new;
  end if;

  if exists (select 1 from public.answer_locks as l where l.answer_id = new.answer_id) then
    raise exception 'subquestion closed: insert on %.% is not allowed (answer % is locked)', tg_table_schema, tg_table_name, new.answer_id
      using errcode = 'AX007';
  end if;
  if public.current_subquestion(v_attempt_id) is distinct from v_subquestion_id then
    raise exception 'subquestion closed: insert on %.% is not allowed (subquestion % is not open)', tg_table_schema, tg_table_name, v_subquestion_id
      using errcode = 'AX007';
  end if;
  return new;
end;
$$;

create trigger answer_revisions_sequential
  before insert on public.answer_revisions
  for each row execute function private.check_sequential_subquestion();

create trigger ai_turns_sequential
  before insert on public.ai_turns
  for each row execute function private.check_sequential_subquestion();

-- ============================================================
-- 6. 권한
-- ============================================================

grant select, insert on table public.answer_locks to service_role;
grant select on table public.answer_locks to authenticated;

create policy answer_locks_select_own on public.answer_locks
  for select to authenticated
  using (answer_id in (select id from public.answers));

revoke execute on function public.current_subquestion(bigint) from public, anon, authenticated;
revoke execute on function public.submit_subquestion(bigint, bigint) from public, anon, authenticated;
grant execute on function public.current_subquestion(bigint), public.submit_subquestion(bigint, bigint) to service_role;
