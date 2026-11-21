-- 나눠 채점 비교와 확신 전·후를 뺀다 (11.21 결정).
--   * 하이라이트는 늘 켠다. 교수는 답안지에서 화면으로만 잠깐 끈다 (기록하지 않는다). → attempts.highlights_on, assign_highlights 삭제.
--   * "이 학생이 사람의 몫을 직접 했다는 확신" 전·후 기록을 뺀다. 단서는 답안지에서 바로 보인다. → work_sessions.confidence_before·after 삭제.
--     열 삭제와 함께 그 열을 쓰는 check 규칙과 work_sessions_confidence_once_idx도 없어진다.
--   * guard_attempt(한 번 적으면 고정)와 guard_exam(채점 중 → 응시 중 되돌리기)에서 highlights_on을 뺀다.
--     채점 중 → 응시 중은 이제 점수나 답안지 열기(채점 기록)가 있으면 막는다.
-- 지워지는 값: 이전 시험들의 시험용 배정 6줄과 확신 6줄.

drop function public.assign_highlights(bigint, bigint[], bigint[]);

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
     or (old.followup_started_at is not null and new.followup_started_at is distinct from old.followup_started_at) then
    raise exception 'attempts: language, started_at, followup_started_at are fixed once written';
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
       and (exists (select 1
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

alter table public.attempts drop column highlights_on;

alter table public.work_sessions
  drop column confidence_before,
  drop column confidence_after;
