-- 시험 상태 되돌리기 (11.21). 실수로 누른 상태 버튼을 한 칸 되돌린다.
-- 기준: 01_기획/FRD.md 3절 "시험 상태", 앱 src/lib/professor/status-core.ts (back_to_*)
--
-- 1) guard_exam: 상태는 앞으로 가거나, 바로 앞 단계로 한 칸만 돌아간다 (두 칸 이상은 거부).
--    * 준비 완료·점검 중·작성 중으로 돌아가는 것은 그 시험에 응시 줄이 하나도 없을 때만: SQLSTATE AX005.
--      응시 줄은 학생이 학번·이름으로 들어올 때 생긴다(create_attempt). 문항 잠금이 풀리면 그 응시의 조건이 남지 않는다.
--      create_attempt는 시험 줄을 for share로 잡고, 이 트리거는 시험 줄을 바꾸는 중이라 둘이 줄을 선다.
--    * 채점 중 → 응시 중은 점수가 하나도 없고 하이라이트 배정도 없을 때만: SQLSTATE AX006.
--      점수 넣기(scores_stage)와 배정(assign_highlights)도 시험 줄을 잡으므로 줄을 선다.
--    * 채점 완료 → 채점 중은 조건이 없다 (점수는 그대로, 점수 CSV의 학번·이름은 다시 채점 완료가 될 때까지 빠진다).
-- 2) change_exam_status: 준비 완료 → 점검 중이면 그 시험의 문항 번역과 개념어 대응표를 지운다.
--    둘 다 준비 완료에서 만든다. 점검 중·작성 중에서 묶음이나 문항·강의자료가 바뀔 수 있으니 다시 최종 완료한 뒤 새로 만든다.
--    응시 줄이 없을 때만 여기까지 오므로 답안 번역이 쓰던 대응표를 지우는 일은 없다.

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

create or replace function public.change_exam_status(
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

  if (p_from, p_to) in (('draft'::public.exam_status, 'checking'::public.exam_status),
                        ('checking'::public.exam_status, 'ready'::public.exam_status))
     and exists (
       select 1
         from public.materials as m
        where m.exam_id = p_exam_id
          and (not exists (select 1 from public.material_pages as p where p.material_id = m.id)
               or exists (select 1 from public.material_pages as p where p.material_id = m.id and p.body is null))
     ) then
    raise exception 'materials_not_converted: exam % has material pages without text', p_exam_id;
  end if;

  -- 준비 완료 → 점검 중: 준비 완료에서 만든 문항 번역·개념어 대응표를 지운다 (머리말 2).
  if p_from = 'ready' and p_to = 'checking' then
    delete from public.content_translations as t
     where t.question_id in (select q.id from public.questions as q where q.exam_id = p_exam_id)
        or t.subquestion_id in (select s.id from public.subquestions as s join public.questions as q on q.id = s.question_id where q.exam_id = p_exam_id)
        or t.followup_sample_id in (
             select f.id
               from public.followup_samples as f
               join public.subquestions as s on s.id = f.subquestion_id
               join public.questions as q on q.id = s.question_id
              where q.exam_id = p_exam_id);
    delete from public.exam_glossaries where exam_id = p_exam_id;
  end if;

  insert into public.state_changes (exam_id, from_status, to_status, actor)
  values (p_exam_id, p_from::text, p_to::text, p_actor);
  return true;
end;
$$;

-- create or replace는 권한을 그대로 둔다. 그래도 한 번 더 못 박는다 (실행은 서버 열쇠만, init_schema 9절).
revoke execute on function public.change_exam_status(bigint, public.exam_status, public.exam_status, text) from public, anon, authenticated;
grant execute on function public.change_exam_status(bigint, public.exam_status, public.exam_status, text) to service_role;
