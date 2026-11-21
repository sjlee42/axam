-- 시험 삭제 (교수의 휴지통 버튼). 응시가 시작되지 않은 시험만 완전히 지운다.
-- 기준: 01_기획/FRD.md 11절 "기록은 고치지 않고 쌓기만 한다" (이의제기 대응 자료).
--
-- 정한 것 (2026-11-21)
--   * 응시 기록이 있는 시험(시작한 응시가 하나라도 있음)은 지우지 않는다. 이의제기 자료가 생겼기 때문이다.
--   * 응시 기록이 없으면 시험과 거기 딸린 줄을 모두 지운다: 문항·근거 자료·점검 결과·발급한 코드(시작 전 응시)·
--     상태 변화·작업 시간·AI 호출 로그. 학생이 남긴 기록은 없으므로 보존할 것이 없다.
--   * 근거 자료 파일(Storage)은 서버가 이 함수가 끝난 뒤 지운다 (Storage는 DB 트랜잭션 밖이다).
--
-- 왜 트리거를 고치나: 쌓기만 하는 표(append_only)·한 번 적는 표(fill_once)·내용 잠금(lock_exam_content)·시험 줄 지키기(guard_exam)가
-- DELETE를 막는다. delete_exam이 트랜잭션 안에서만 켜는 표시(설정값 axam.deleting_exam)가 있을 때만 DELETE를 통과시킨다.
-- 표시는 set_config(..., true)라 이 트랜잭션이 끝나면 사라진다. 서버 열쇠로도 SQL을 직접 돌릴 수는 없으므로(RPC만 부른다)
-- 표시를 켜는 것은 이 함수뿐이다. UPDATE는 표시와 상관없이 지금처럼 막는다.
-- 표시 확인 식은 트리거마다 그대로 적는다 (따로 함수로 빼면 서버 열쇠 역할에 private 함수 실행 권한을 줘야 한다).

create or replace function private.append_only() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('axam.deleting_exam', true), '') <> '' then
    return old;
  end if;
  raise exception 'append-only: % on %.% is not allowed', tg_op, tg_table_schema, tg_table_name;
end;
$$;

create or replace function private.fill_once() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_column text;
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('axam.deleting_exam', true), '') <> '' then
      return old;
    end if;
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

-- 내용 잠금은 init_schema와 같고, 시험을 지우는 중의 DELETE만 통과시킨다.
create or replace function private.lock_exam_content() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_rows jsonb[] := '{}';
  v_row jsonb;
  v_status public.exam_status;
begin
  if tg_op = 'DELETE' and coalesce(current_setting('axam.deleting_exam', true), '') <> '' then
    return old;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    v_rows := array_append(v_rows, to_jsonb(old));
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_rows := array_append(v_rows, to_jsonb(new));
  end if;

  foreach v_row in array v_rows loop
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

-- 시험 줄 지키기는 init_schema와 같고, DELETE는 delete_exam 안에서만 받는다.
create or replace function private.guard_exam() returns trigger
language plpgsql
set search_path = ''
as $$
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
  if new.status < old.status and not (old.status = 'checking' and new.status = 'draft') then
    raise exception 'exams: status cannot go back from % to %', old.status, new.status;
  end if;
  return new;
end;
$$;

-- 시험 하나를 지운다. 교수 본인의 시험이 아니면 'not found', 응시 기록이 있으면 SQLSTATE AX004.
-- 시험 줄과 응시 줄을 잠근 뒤(for update) 응시 기록을 보므로, 그사이 응시가 시작되거나 코드가 새로 발급되지 않는다.
-- 응시 기록 = 시작한 응시(started_at) 또는 답안 칸. 답안 칸은 응시 시작 때 생기므로 시작 전 응시에는 학생 기록이 없다.
-- 다른 RPC처럼 서버 열쇠(service_role)만 부른다. 교수 확인과 비밀번호 확인은 서버가 먼저 하고, 여기서도 주인을 한 번 더 본다.
create function public.delete_exam(p_exam_id bigint, p_professor_id uuid) returns void
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.exams as e where e.id = p_exam_id and e.professor_id = p_professor_id for update;
  if not found then
    raise exception 'delete_exam: exam % not found', p_exam_id;
  end if;

  perform 1 from public.attempts as a where a.exam_id = p_exam_id for update;
  if exists (select 1 from public.attempts as a where a.exam_id = p_exam_id and a.started_at is not null)
     or exists (select 1 from public.answers as w join public.attempts as a on a.id = w.attempt_id where a.exam_id = p_exam_id) then
    raise exception using errcode = 'AX004', message = format('delete_exam: exam %s has attempt records', p_exam_id);
  end if;

  perform set_config('axam.deleting_exam', p_exam_id::text, true);

  -- 응시 쪽 (시작 전 응시와 그 기록)
  delete from public.ai_calls where exam_id = p_exam_id;
  delete from public.state_changes
   where exam_id = p_exam_id or attempt_id in (select id from public.attempts where exam_id = p_exam_id);
  delete from public.work_sessions
   where exam_id = p_exam_id or attempt_id in (select id from public.attempts where exam_id = p_exam_id);
  delete from public.time_extensions where attempt_id in (select id from public.attempts where exam_id = p_exam_id);
  delete from public.direct_asks where attempt_id in (select id from public.attempts where exam_id = p_exam_id);
  delete from public.attempt_identities where attempt_id in (select id from public.attempts where exam_id = p_exam_id);
  delete from public.attempts where exam_id = p_exam_id;

  -- 점검 결과 (소문항을 가리키므로 문항보다 먼저)
  delete from public.leak_check_items
   where run_id in (
     select r.id
       from public.leak_check_runs as r
       join public.subquestions as s on s.id = r.subquestion_id
       join public.questions as q on q.id = s.question_id
      where q.exam_id = p_exam_id);
  delete from public.leak_check_runs
   where subquestion_id in (
     select s.id from public.subquestions as s join public.questions as q on q.id = s.question_id where q.exam_id = p_exam_id);

  -- 시험 내용 (문항을 지우면 소문항·채점 기준·확인 질문 샘플·문항 번역이, 자료를 지우면 쪽이 따라 지워진다)
  delete from public.exam_glossaries where exam_id = p_exam_id;
  delete from public.questions where exam_id = p_exam_id;
  delete from public.materials where exam_id = p_exam_id;
  delete from public.exams where id = p_exam_id;

  perform set_config('axam.deleting_exam', '', true);
end;
$$;

revoke execute on function public.delete_exam(bigint, uuid) from public, anon, authenticated;
grant execute on function public.delete_exam(bigint, uuid) to service_role;
