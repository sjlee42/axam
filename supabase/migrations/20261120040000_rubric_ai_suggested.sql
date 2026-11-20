-- S1 저장 함수가 채점 기준 항목의 "AI가 나눠 제안한 것인지"(rubric_items.ai_suggested)를 쓰게 한다 (구현순서 C-3).
-- 기준: 01_기획/FRD.md 4절 "문항과 채점 기준", 01_기획/데이터구조.md rubric_items
--
-- 20261120013000_exam_setup.sql의 save_exam_setup 본문을 그대로 옮기고 ai_suggested만 더했다. 바뀐 것은 기준 항목의 넣기·고치기 두 곳이다.
--   * 넣기: rubric 줄의 "ai_suggested"(없으면 false)를 적는다. [AI로 나누기]에서 온 항목은 화면이 true로 보낸다.
--   * 고치기: 한 번 true였던 줄은 true로 남는다 (ai_suggested = ai_suggested or 보낸 값). 교수가 고쳐도 출처 기록은 지우지 않는다.
--     보낸 값이 없으면(예전 화면) false로 읽어 그대로 둔다.
--   * 관련 쪽(related_pages)은 여전히 쓰지 않는다 (화면에 칸이 없다).
--
-- p_questions 모양 (바뀐 곳: rubric 줄의 ai_suggested):
--   [{"id": 1 | null, "passage": "...",
--     "subquestions": [{"id": 3 | null, "prompt": "...", "char_limit": 400, "bundle": "B" | null, "ai_question_limit": 10,
--                       "rubric": [{"id": 5 | null, "name": "...", "description": "...", "points": 3, "ai_suggested": false}],
--                       "common_followups": [{"id": 7 | null, "kind": "reason", "body": "..."}]}]}]
-- 나머지 규칙은 20261120013000_exam_setup.sql 머리말과 같다.

create or replace function public.save_exam_setup(
  p_exam_id bigint,
  p_title text,
  p_duration_minutes integer,
  p_questions jsonb,
  p_bundles_only boolean
) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_status public.exam_status;
  v_q jsonb;
  v_s jsonb;
  v_r jsonb;
  v_f jsonb;
  v_qi integer;
  v_si integer;
  v_ri integer;
  v_q_id bigint;
  v_s_id bigint;
  v_keep_q bigint[] := '{}';
  v_keep_s bigint[] := '{}';
  v_keep_r bigint[] := '{}';
  v_keep_f bigint[] := '{}';
begin
  select e.status into v_status from public.exams as e where e.id = p_exam_id for update;
  if not found then
    raise exception 'save_exam_setup: exam % not found', p_exam_id;
  end if;
  if jsonb_typeof(p_questions) is distinct from 'array' then
    raise exception 'save_exam_setup: questions must be an array';
  end if;

  -- 점검 중: 묶음만. 소문항 번호는 이 시험의 것이어야 한다.
  if p_bundles_only then
    if v_status not in ('draft', 'checking') then
      raise exception 'save_exam_setup: exam is %, bundles are locked', v_status;
    end if;
    for v_q in select * from jsonb_array_elements(p_questions) loop
      for v_s in select * from jsonb_array_elements(v_q -> 'subquestions') loop
        -- 점검 중인 시험은 묶음이 모두 정해진 채로 넘어왔다 ([선택 완료]). 비우면 다시 고치기로 돌아가야 한다.
        if v_status = 'checking' and v_s ->> 'bundle' is null then
          raise exception 'save_exam_setup: bundle is required while checking (subquestion %)', v_s ->> 'id';
        end if;
        update public.subquestions as s
           set bundle = (v_s ->> 'bundle')::public.bundle
          from public.questions as q
         where s.id = (v_s ->> 'id')::bigint and q.id = s.question_id and q.exam_id = p_exam_id;
        if not found then
          raise exception 'save_exam_setup: subquestion % is not in exam %', v_s ->> 'id', p_exam_id;
        end if;
      end loop;
    end loop;
    return;
  end if;

  if v_status <> 'draft' then
    raise exception 'save_exam_setup: exam is %, content is locked', v_status;
  end if;

  update public.exams set title = p_title, duration_minutes = p_duration_minutes where id = p_exam_id;

  -- 1) 남길 줄 번호를 모으고, 그 번호가 이 시험의 것인지 본다.
  for v_q in select * from jsonb_array_elements(p_questions) loop
    if v_q ->> 'id' is not null then
      if not exists (select 1 from public.questions where id = (v_q ->> 'id')::bigint and exam_id = p_exam_id) then
        raise exception 'save_exam_setup: question % is not in exam %', v_q ->> 'id', p_exam_id;
      end if;
      v_keep_q := v_keep_q || (v_q ->> 'id')::bigint;
    end if;
    for v_s in select * from jsonb_array_elements(coalesce(v_q -> 'subquestions', '[]')) loop
      if v_s ->> 'id' is not null then
        if v_q ->> 'id' is null or not exists (
          select 1 from public.subquestions where id = (v_s ->> 'id')::bigint and question_id = (v_q ->> 'id')::bigint
        ) then
          raise exception 'save_exam_setup: subquestion % is not under question %', v_s ->> 'id', v_q ->> 'id';
        end if;
        v_keep_s := v_keep_s || (v_s ->> 'id')::bigint;
      end if;
      for v_r in select * from jsonb_array_elements(coalesce(v_s -> 'rubric', '[]')) loop
        if v_r ->> 'id' is not null then
          if v_s ->> 'id' is null or not exists (
            select 1 from public.rubric_items where id = (v_r ->> 'id')::bigint and subquestion_id = (v_s ->> 'id')::bigint
          ) then
            raise exception 'save_exam_setup: rubric item % is not under subquestion %', v_r ->> 'id', v_s ->> 'id';
          end if;
          v_keep_r := v_keep_r || (v_r ->> 'id')::bigint;
        end if;
      end loop;
      for v_f in select * from jsonb_array_elements(coalesce(v_s -> 'common_followups', '[]')) loop
        if v_f ->> 'id' is not null then
          if v_s ->> 'id' is null or not exists (
            select 1 from public.followup_samples
             where id = (v_f ->> 'id')::bigint and subquestion_id = (v_s ->> 'id')::bigint and is_common
          ) then
            raise exception 'save_exam_setup: common followup % is not under subquestion %', v_f ->> 'id', v_s ->> 'id';
          end if;
          v_keep_f := v_keep_f || (v_f ->> 'id')::bigint;
        end if;
      end loop;
    end loop;
  end loop;

  -- 2) 보낸 목록에 없는 줄을 지운다 (아래에서 위로). 누수 점검 기록이 있는 소문항은 지우지 않는다.
  if exists (
    select 1
      from public.subquestions as s
      join public.questions as q on q.id = s.question_id
     where q.exam_id = p_exam_id
       and not (s.id = any (v_keep_s))
       and exists (select 1 from public.leak_check_runs as l where l.subquestion_id = s.id)
  ) then
    raise exception 'save_exam_setup: a subquestion with leak checks cannot be deleted';
  end if;

  delete from public.followup_samples as f
   using public.subquestions as s, public.questions as q
   where f.subquestion_id = s.id and s.question_id = q.id and q.exam_id = p_exam_id
     and f.is_common and not (f.id = any (v_keep_f));
  delete from public.rubric_items as r
   using public.subquestions as s, public.questions as q
   where r.subquestion_id = s.id and s.question_id = q.id and q.exam_id = p_exam_id
     and not (r.id = any (v_keep_r));
  delete from public.subquestions as s
   using public.questions as q
   where s.question_id = q.id and q.exam_id = p_exam_id
     and not (s.id = any (v_keep_s));
  delete from public.questions as q
   where q.exam_id = p_exam_id and not (q.id = any (v_keep_q));

  -- 3) 고치거나 넣는다. 순서는 목록 순서.
  v_qi := 0;
  for v_q in select * from jsonb_array_elements(p_questions) loop
    v_qi := v_qi + 1;
    if v_q ->> 'id' is null then
      insert into public.questions (exam_id, position, passage)
      values (p_exam_id, v_qi, v_q ->> 'passage')
      returning id into v_q_id;
    else
      v_q_id := (v_q ->> 'id')::bigint;
      update public.questions set position = v_qi, passage = v_q ->> 'passage' where id = v_q_id;
    end if;

    v_si := 0;
    for v_s in select * from jsonb_array_elements(coalesce(v_q -> 'subquestions', '[]')) loop
      v_si := v_si + 1;
      if v_s ->> 'id' is null then
        insert into public.subquestions (question_id, position, prompt, char_limit, bundle, ai_question_limit)
        values (v_q_id, v_si, v_s ->> 'prompt', (v_s ->> 'char_limit')::integer,
                (v_s ->> 'bundle')::public.bundle, (v_s ->> 'ai_question_limit')::integer)
        returning id into v_s_id;
      else
        v_s_id := (v_s ->> 'id')::bigint;
        update public.subquestions
           set position = v_si, prompt = v_s ->> 'prompt', char_limit = (v_s ->> 'char_limit')::integer,
               bundle = (v_s ->> 'bundle')::public.bundle, ai_question_limit = (v_s ->> 'ai_question_limit')::integer
         where id = v_s_id;
      end if;

      v_ri := 0;
      for v_r in select * from jsonb_array_elements(coalesce(v_s -> 'rubric', '[]')) loop
        v_ri := v_ri + 1;
        if v_r ->> 'id' is null then
          insert into public.rubric_items (subquestion_id, position, name, description, points, ai_suggested)
          values (v_s_id, v_ri, v_r ->> 'name', v_r ->> 'description', (v_r ->> 'points')::numeric,
                  coalesce((v_r ->> 'ai_suggested')::boolean, false));
        else
          update public.rubric_items
             set position = v_ri, name = v_r ->> 'name', description = v_r ->> 'description', points = (v_r ->> 'points')::numeric,
                 ai_suggested = ai_suggested or coalesce((v_r ->> 'ai_suggested')::boolean, false)
           where id = (v_r ->> 'id')::bigint;
        end if;
      end loop;

      for v_f in select * from jsonb_array_elements(coalesce(v_s -> 'common_followups', '[]')) loop
        if v_f ->> 'id' is null then
          insert into public.followup_samples (subquestion_id, kind, body, is_common)
          values (v_s_id, (v_f ->> 'kind')::public.followup_kind, v_f ->> 'body', true);
        else
          update public.followup_samples
             set kind = (v_f ->> 'kind')::public.followup_kind, body = v_f ->> 'body'
           where id = (v_f ->> 'id')::bigint;
        end if;
      end loop;
    end loop;
  end loop;
end;
$$;

revoke execute on function public.save_exam_setup(bigint, text, integer, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.save_exam_setup(bigint, text, integer, jsonb, boolean) to service_role;
