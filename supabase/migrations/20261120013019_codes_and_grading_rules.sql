-- 응시 코드 발급 함수, 점수·확인 질문을 받는 때를 DB가 막기 (구현순서 C-2 상태 버튼·응시 코드).
-- 기준: 01_기획/FRD.md 3·6·9절, 01_기획/데이터구조.md "서버 코드가 꼭 지킬 규칙" 7, docs/구현순서.md C-2
--
-- 1) issue_access_codes: 응시 코드와 실명 대응표를 한 번에 넣는다.
--    서버가 확인하고 넣으면, 같은 학번을 두 곳에서 동시에 발급할 때 둘 다 통과한다(서버 규칙 7 "한 학번에 응시 하나").
--    시험 줄을 잠그고(for update) 같은 학번이 있는지 본 뒤 넣는다. 응시 줄과 대응표 줄은 다 들어가거나 하나도 안 들어간다
--    (대응표 없는 응시 코드가 남으면 누구 것인지 모르는 코드가 된다).
--    코드와 가명은 서버가 난수로 만들어 넘긴다 (Postgres 난수보다 서버의 crypto가 낫고, 테스트에서 값을 정할 수 있다).
--    채점 중·채점 완료인 시험에는 발급하지 않는다.
--
-- 2) scores: 시험이 채점 중이고 응시가 완료일 때만 받는다. 지금은 서버만 확인해서, 확인과 넣기 사이에 [채점 완료]로 넘어가면
--    점수가 들어간다. 넣을 때 시험 줄을 잠가(for share) [채점 완료]의 상태 변경과 줄을 세운다.
--
-- 3) followup_questions: 응시가 확인 질문 중이고 10분이 아직 시작되지 않았을 때만 받는다.
--    서버가 여럿이면 한 서버가 10분을 시작한 뒤 다른 서버가 질문을 더 넣을 수 있다 (학생은 이미 보던 화면에 없던 질문이 생긴다).
--    응시 줄을 잠가(for share) 10분 시작과 줄을 세운다.

create function public.issue_access_codes(p_exam_id bigint, p_rows jsonb) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_status public.exam_status;
  v_row jsonb;
  v_attempt_id bigint;
  v_dup text;
begin
  select e.status into v_status from public.exams as e where e.id = p_exam_id for update;
  if not found then
    raise exception 'issue_access_codes: exam % not found', p_exam_id;
  end if;
  if v_status in ('grading', 'graded') then
    raise exception 'issue_access_codes: exam is %, codes are closed', v_status;
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'issue_access_codes: rows must be a non-empty array';
  end if;

  -- 같은 학번: 이 시험에 이미 있거나, 이번 목록 안에서 두 번
  select r ->> 'student_no' into v_dup
    from jsonb_array_elements(p_rows) as r
   where exists (
           select 1 from public.attempt_identities as i
             join public.attempts as a on a.id = i.attempt_id
            where a.exam_id = p_exam_id and i.student_no = r ->> 'student_no')
   limit 1;
  if v_dup is null then
    select r ->> 'student_no' into v_dup
      from jsonb_array_elements(p_rows) as r
     group by r ->> 'student_no'
    having count(*) > 1
     limit 1;
  end if;
  if v_dup is not null then
    raise exception 'issue_access_codes: duplicate student %', v_dup;
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    insert into public.attempts (exam_id, access_code, pseudonym)
    values (p_exam_id, v_row ->> 'access_code', v_row ->> 'pseudonym')
    returning id into v_attempt_id;
    insert into public.attempt_identities (attempt_id, student_no, name)
    values (v_attempt_id, v_row ->> 'student_no', nullif(v_row ->> 'name', ''));
  end loop;
end;
$$;

revoke execute on function public.issue_access_codes(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.issue_access_codes(bigint, jsonb) to service_role;

create function private.check_score_stage() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_exam public.exam_status;
  v_attempt public.attempt_status;
begin
  select e.status, a.status into v_exam, v_attempt
    from public.answers as w
    join public.attempts as a on a.id = w.attempt_id
    join public.exams as e on e.id = a.exam_id
   where w.id = new.answer_id
     for share of e;
  if v_exam is distinct from 'grading' or v_attempt is distinct from 'completed' then
    raise exception 'wrong stage: score is not allowed (exam %, attempt %)', v_exam, v_attempt;
  end if;
  return new;
end;
$$;

create trigger scores_stage
before insert on public.scores
for each row execute function private.check_score_stage();

create function private.check_followup_question_stage() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
  v_started timestamptz;
begin
  select a.status, a.followup_started_at into v_status, v_started
    from public.answers as w
    join public.attempts as a on a.id = w.attempt_id
   where w.id = new.answer_id
     for share of a;
  if v_status is distinct from 'followup' or v_started is not null then
    raise exception 'wrong stage: followup question is not allowed (attempt %, timer started %)', v_status, v_started;
  end if;
  return new;
end;
$$;

create trigger followup_questions_stage
before insert on public.followup_questions
for each row execute function private.check_followup_question_stage();
