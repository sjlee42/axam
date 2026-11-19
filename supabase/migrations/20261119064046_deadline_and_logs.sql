-- 가천-AXAM 두 번째 마이그레이션 (2026-11-19): 한 번 적으면 못 고치는 표에 줄이 쌓이기 전에 넣을 것
-- 기준: docs/구현순서.md 0-3 · 쉬운 설명: 01_기획/데이터구조.md
--
--   1. 마감 지난 저장 거부 (답안 줄·확인 답변 줄·AI 대화 줄)
--   2. 누수 점검 기록에 시험 AI 지시문 버전
--   3. AI 호출 기록에 '테스트'·'3단 비교' 용도. 이 둘만 시험 없이 기록할 수 있다
--   4. 교수 작업 시간에 "처음 한 번 드는 시간" 단계
--
-- 새 표·새 함수는 없다. 고친 함수는 create or replace라 첫 마이그레이션에서 정한 권한이 그대로 남는다.

-- ============================================================
-- 1. 마감 지난 저장 거부
-- ============================================================
-- 마감
--   * 답안 줄·AI 대화 줄: 시작 시각 + 시험 시간 + 시간 연장 합
--   * 확인 답변 줄: 확인 질문 시작 시각 + 10분 (FRD 7절). 시간 연장은 응시 시간에만 붙고 여기에는 붙지 않는다
--     (FRD 4절 "응시 시간이 끝나면 자동 제출, 연장이 있으면 그만큼 늦춘다"). 확인 질문 중에는 AI를 쓰지 않아
--     AI 장애로 잃는 시간이 없고, 생성이 실패하면 10분을 시작하지 않는다 (FRD 8절).
--     확인 질문 시작 시각이 비어 있으면(질문이 아직 준비되지 않음) 받지 않는다.
-- 여유 15초: 화면은 마감 순간에 입력을 잠그지만, 그 순간의 마지막 자동 저장이 네트워크 때문에 늦게 도착한다.
--   서버는 늦게 온 AI 응답을 여유 없이 마감으로 거른다. DB는 마지막으로 한 번 더 막는다.
-- 비교 시각 now()는 트랜잭션 시작 시각이고, 줄의 created_at 기본값도 같은 now()다.
--   그래서 받은 줄은 언제나 created_at <= 마감 + 15초다. 서버는 줄 하나를 요청 하나(트랜잭션 하나)로 넣는다.
-- 문장 나누기(인자 'after')는 마감과 상관없다.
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
begin
  -- 확인 답변 줄이면 기준 단계가 '확인 질문 중', 아니면 '응시 중'. (ai_turns에는 is_followup 칸이 없어 '응시 중')
  if coalesce((to_jsonb(new) ->> 'is_followup')::boolean, false) then
    v_stage := 'followup'::public.attempt_status;
  else
    v_stage := 'in_progress'::public.attempt_status;
  end if;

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
-- 2. 누수 점검 기록에 시험 AI 지시문 버전
-- ============================================================
-- 점검 전·후 샌 요청 수를 비교할 때, 그 사이에 바뀐 것이 문항 문구(prompt_snapshot)인지
-- 시험 AI 지시문인지 가려야 한다. 아직 줄이 없어 빈칸 없이 바로 넣는다.
alter table public.leak_check_runs add column prompt_version text not null;

-- ============================================================
-- 3. AI 호출 기록: '테스트'·'3단 비교'
-- ============================================================
-- test: 시험 AI 응답 테스트(스크립트), compare: 3단 비교(범용 AI / 한 줄 지시문 AI / 시험 AI).
-- 이 둘은 시험 없이 부를 수 있어 시험 번호를 비워 둘 수 있다. 시험이 없으면 응시도 없다.
-- 나머지 용도는 지금처럼 시험 번호가 꼭 있다.
alter table public.ai_calls drop constraint ai_calls_purpose_check;
alter table public.ai_calls add constraint ai_calls_purpose_check check (purpose in (
  'exam_ai', 'leak_check', 'rubric_split', 'followup_question', 'followup_verdict', 'highlight', 'translation',
  'test', 'compare'
));
alter table public.ai_calls alter column exam_id drop not null;
alter table public.ai_calls add constraint ai_calls_exam_required_check check (
  exam_id is not null or (purpose in ('test', 'compare') and attempt_id is null)
);

-- ============================================================
-- 4. 교수 작업 시간: 처음 한 번 드는 시간
-- ============================================================
-- setup_once: 처음 한 번 드는 시간 (근거 자료 올리기처럼 다음 학기에 다시 쓰는 일).
-- setup·precheck는 시험마다 드는 시간, grading은 답안 한 장당 시간이다 (PRD 8절 교수 부담, 손익분기 계산).
-- 처음 한 번 드는 일도 어느 시험을 만들면서 했는지 시험에 붙인다.
alter table public.work_sessions drop constraint work_sessions_stage_check;
alter table public.work_sessions add constraint work_sessions_stage_check
  check (stage in ('setup_once', 'setup', 'precheck', 'grading'));
