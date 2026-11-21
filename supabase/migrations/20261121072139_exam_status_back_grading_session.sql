-- 시험 상태 되돌리기 보완 (11.21, exam_status_back 다음).
-- 채점 중 → 응시 중은 채점 기록(work_sessions stage grading)이 있어도 막는다: SQLSTATE AX006.
-- 교수가 채점 중에 답안지를 열기만 해도 채점 기록이 생기고, 그러면 하이라이트 쓰기·켬끔 배정이 영영 막힌다
-- (assign_highlights·save_answer_highlights가 같은 기록을 본다). 되돌렸다 다시 닫으면 배정을 못 하는 시험이 남는다.
-- 앱 status-core blockersFor("back_to_open")의 gradingOpened와 같은 셋(점수·배정·채점 기록)을 본다.

create or replace function private.guard_exam() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_order public.exam_status[] := enum_range(null::public.exam_status);
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('axam.deleting_exam', true), '') <> '' then
      return old;
    end if;
    raise exception 'exams: DELETE is not allowed';
  end if;

  if new.professor_id <> old.professor_id then
    raise exception 'exams: professor_id cannot change';
  end if;
  if new.rulebook_version <> old.rulebook_version and old.status not in ('draft', 'checking') then
    raise exception 'exams: rulebook_version is fixed after status %', old.status;
  end if;

  if new.status < old.status then
    if array_position(v_order, new.status) <> array_position(v_order, old.status) - 1 then
      raise exception 'exams: status cannot go back from % to % (one step only)', old.status, new.status;
    end if;
    if new.status <= 'ready' and exists (select 1 from public.attempts as a where a.exam_id = new.id) then
      raise exception using errcode = 'AX005',
        message = format('exams: status cannot go back from %s to %s (exam has attempts)', old.status, new.status);
    end if;
    if old.status = 'grading'
       and (exists (select 1 from public.attempts as a where a.exam_id = new.id and a.highlights_on is not null)
            or exists (select 1
                         from public.work_sessions as ws
                         join public.attempts as a on a.id = ws.attempt_id
                        where a.exam_id = new.id and ws.stage = 'grading')
            or exists (select 1
                         from public.scores as s
                         join public.answers as w on w.id = s.answer_id
                         join public.attempts as a on a.id = w.attempt_id
                        where a.exam_id = new.id)) then
      raise exception using errcode = 'AX006',
        message = 'exams: status cannot go back from grading to open (grading has started)';
    end if;
  end if;
  return new;
end;
$$;
