-- 하이라이트 없이 채점하는 응시 (보안 점검 중요 7). 파일 이름의 시각은 자리표시다 (적용할 때 정한다).
-- 기준: 01_기획/FRD.md 8절 "하이라이트·일치·번역 생성 실패"·9절 "나눠 채점 비교", src/lib/professor/grading-core.ts·highlights-core.ts
--
-- 왜
--   * [응시 닫기] 뒤 일괄 처리(scripts/after_exam.ts) 전에 답안지를 열면 채점 기록이 생겨,
--     save_answer_highlights와 assign_highlights가 그 시험에서 영영 막혔다.
--   * 그래서 서버는 시험의 완료된 응시가 모두 "하이라이트 준비됨"일 때만 채점(채점 기록·점수)을 시작한다.
--     준비됨 = 응시의 답안 칸마다 highlight_runs가 있거나, 측정에서 뺀 응시.
--   * 하이라이트 만들기가 계속 실패하는 응시가 있으면 채점을 못 하므로, 교수가 그 응시만
--     "하이라이트 없이 채점 (측정에서 제외)"로 뺀다. 그 시각을 응시 줄에 남긴다.
--
-- 규칙
--   * highlights_excluded_at은 한 번 적으면 고정이다 (guard_attempt). 되돌릴 수 없다.
--   * 적는 조건(시험 채점 중, 응시 완료, 답안지를 연 적 없음)은 서버(highlights-core)가 본다. 적기는 서버 열쇠로만 한다.
--   * 뺀 응시는 나눠 채점 배정(assign_highlights)에 넣지 않는다 (켬·끔 없음, highlights_on은 null).

alter table public.attempts
  add column highlights_excluded_at timestamptz;

comment on column public.attempts.highlights_excluded_at is '하이라이트를 만들지 못해 교수가 하이라이트 없이 채점하기로 한 시각 (나눠 채점 비교에서 제외), 한 번 적으면 고정';

-- 응시 줄 지키기: 측정에서 뺀 기록도 한 번 적히면 고정이다 (나머지는 init_schema와 같다).
create or replace function private.guard_attempt() returns trigger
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
  if old.highlights_excluded_at is not null and new.highlights_excluded_at is distinct from old.highlights_excluded_at then
    raise exception 'attempts: highlights_excluded_at is fixed once written';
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

-- 하이라이트 켬·끔 배정: 켬·끔 목록은 측정에서 뺀 응시를 빼고 완료된 응시와 정확히 같아야 한다 (나머지는 20261120020045와 같다).
create or replace function public.assign_highlights(p_exam_id bigint, p_on bigint[], p_off bigint[]) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_status public.exam_status;
  v_all bigint[] := coalesce(p_on, '{}') || coalesce(p_off, '{}');
begin
  select e.status into v_status from public.exams as e where e.id = p_exam_id for update;
  if not found then
    raise exception 'assign_highlights: exam % not found', p_exam_id;
  end if;
  if v_status <> 'grading' then
    raise exception 'assign_highlights: exam is %, not grading', v_status;
  end if;
  if exists (
    select 1 from public.scores as s
      join public.answers as w on w.id = s.answer_id
      join public.attempts as a on a.id = w.attempt_id
     where a.exam_id = p_exam_id
  ) or exists (
    select 1 from public.work_sessions as ws
      join public.attempts as a on a.id = ws.attempt_id
     where a.exam_id = p_exam_id and ws.stage = 'grading'
  ) then
    raise exception 'assign_highlights: grading has started';
  end if;
  if exists (select 1 from public.attempts where exam_id = p_exam_id and highlights_on is not null) then
    raise exception 'assign_highlights: already assigned';
  end if;
  if cardinality(v_all) = 0
     or cardinality(v_all) <> (select count(distinct x) from unnest(v_all) as x)
     or array(select x from unnest(v_all) as x order by x)
        is distinct from array(
          select id from public.attempts
           where exam_id = p_exam_id and status = 'completed' and highlights_excluded_at is null
           order by id
        ) then
    raise exception 'assign_highlights: attempts do not match the completed attempts of exam %', p_exam_id;
  end if;

  update public.attempts
     set highlights_on = (id = any (coalesce(p_on, '{}')))
   where exam_id = p_exam_id and id = any (v_all);
end;
$$;

revoke execute on function public.assign_highlights(bigint, bigint[], bigint[]) from public, anon, authenticated;
grant execute on function public.assign_highlights(bigint, bigint[], bigint[]) to service_role;
