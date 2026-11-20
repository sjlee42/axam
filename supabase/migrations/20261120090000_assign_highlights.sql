-- 하이라이트 켬·끔 배정 (구현순서 C-5 3, FRD 9절 "나눠 채점 비교"). 나누는 방법(분량 순 짝짓기)은 서버(highlights-core)가 정하고,
-- 여기서는 받을 수 있는 때인지 다시 보고 한 번에 적는다 (다 되거나 하나도 안 된다).
--
-- 규칙
--   * 시험 줄을 잠그고(for update) 본다. 점수 넣기(scores_stage)는 같은 줄을 for share로 잡으므로, 확인과 적기 사이에 점수가 들어오지 않는다.
--   * 시험이 채점 중이어야 한다. 점수가 하나라도 있거나 답안지를 하나라도 열었으면(채점 기록) 안 된다.
--     배정 전에는 답안지가 하이라이트를 켠 채 보이므로, 이미 본 답안이 '끔'으로 가면 비교가 섞인다. 채점 시간도 섞인다.
--   * 그 시험에 이미 배정된 응시가 있으면 안 된다 (한 번만. highlights_on은 한 번 적으면 고정).
--   * 켬·끔 목록을 합치면 그 시험의 완료된 응시와 정확히 같아야 한다 (빠지거나, 겹치거나, 다른 시험의 응시가 섞이면 안 된다).

create function public.assign_highlights(p_exam_id bigint, p_on bigint[], p_off bigint[]) returns void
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
        is distinct from array(select id from public.attempts where exam_id = p_exam_id and status = 'completed' order by id) then
    raise exception 'assign_highlights: attempts do not match the completed attempts of exam %', p_exam_id;
  end if;

  update public.attempts
     set highlights_on = (id = any (coalesce(p_on, '{}')))
   where exam_id = p_exam_id and id = any (v_all);
end;
$$;

revoke execute on function public.assign_highlights(bigint, bigint[], bigint[]) from public, anon, authenticated;
grant execute on function public.assign_highlights(bigint, bigint[], bigint[]) to service_role;
