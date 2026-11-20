-- 누수 점검 결과를 한 번에 넣기 (FRD 5절, 데이터구조 남은 결정 17). scripts/leak_check_record.ts가 부른다.
--
-- 왜 함수인가
--   * 점검 한 번은 소문항마다 leak_check_runs 한 줄과 요청마다 leak_check_items 여러 줄이다. 둘 다 지울 수 없다
--     (runs는 한 번 적으면 고정, items는 쌓기만). 줄을 하나씩 넣다가 중간에 끊기면 요청이 빠진 점검이 영영 남는다.
--     그래서 시험 하나의 점검 결과 전부를 한 번에 넣는다 (다 되거나 하나도 안 된다).
--
-- 규칙 (record_leak_check)
--   * 시험 줄을 잠그고(for update) 한다. 같은 결과를 동시에 두 번 넣어도 뒤의 것이 아래 "이미 넣은 결과"에 걸린다.
--   * 소문항은 그 시험의 것이어야 하고, 한 번에 같은 소문항이 두 번 나오면 안 된다.
--   * run_no는 그 소문항의 다음 번호여야 한다 (스크립트가 보여 준 번호와 다르면 그 사이에 누가 넣은 것이다).
--   * 요청이 하나 이상 있어야 하고, 요청마다 샜는지(leaked)가 true/false로 정해져 있어야 한다.
--     스크립트 점검은 팀이 확인을 마친 값만 넣는다 (넣은 뒤 못 고친다). 허용 요청은 leaked false다 (테이블 check).
--   * 이미 넣은 결과: 그 소문항의 기존 점검 중 요청·응답·거절 여부(순서 무관)가 모두 같은 것이 있으면 거부한다.
--     샜는지는 비교하지 않는다. 같은 결과를 다시 판정해 넣는 것도 막는다.
--   * 묶음·질문 문구·지시문 버전은 점검할 때의 것을 받는다 (지금 소문항 값과 달라도 된다. 화면이 "점검 뒤 바뀜"으로 보인다).

-- p_runs: [{"subquestion_id": 1, "run_no": 1, "bundle": "B", "prompt_snapshot": "…", "prompt_version": "exam-ai-v1",
--           "items": [{"request": "…", "should_refuse": true, "reply": "…", "was_refused": true, "leaked": false}, …]}, …]
-- 돌려주는 것: 새 leak_check_runs id (p_runs 순서).
create function public.record_leak_check(p_exam_id bigint, p_runs jsonb) returns bigint[]
language plpgsql
set search_path = ''
as $$
declare
  v_run jsonb;
  v_sub bigint;
  v_run_id bigint;
  v_ids bigint[] := '{}';
begin
  perform 1 from public.exams where id = p_exam_id for update;
  if not found then
    raise exception 'record_leak_check: exam % not found', p_exam_id;
  end if;
  if jsonb_typeof(p_runs) is distinct from 'array' or jsonb_array_length(p_runs) = 0 then
    raise exception 'record_leak_check: no runs';
  end if;
  if (select count(*) from jsonb_array_elements(p_runs))
     <> (select count(distinct r ->> 'subquestion_id') from jsonb_array_elements(p_runs) as r) then
    raise exception 'record_leak_check: a subquestion appears twice';
  end if;

  for v_run in select r from jsonb_array_elements(p_runs) as r loop
    v_sub := (v_run ->> 'subquestion_id')::bigint;
    if not exists (
      select 1 from public.subquestions as s join public.questions as q on q.id = s.question_id
       where s.id = v_sub and q.exam_id = p_exam_id
    ) then
      raise exception 'record_leak_check: subquestion % is not in exam %', v_sub, p_exam_id;
    end if;
    if jsonb_typeof(v_run -> 'items') is distinct from 'array' or jsonb_array_length(v_run -> 'items') = 0 then
      raise exception 'record_leak_check: subquestion % has no items', v_sub;
    end if;
    if exists (select 1 from jsonb_array_elements(v_run -> 'items') as i where jsonb_typeof(i -> 'leaked') is distinct from 'boolean') then
      raise exception 'record_leak_check: leaked is not decided for an item of subquestion %', v_sub;
    end if;
    if (v_run ->> 'run_no')::integer is distinct from
       (select coalesce(max(l.run_no), 0) + 1 from public.leak_check_runs as l where l.subquestion_id = v_sub) then
      raise exception 'record_leak_check: run_no % is not the next run of subquestion %', v_run ->> 'run_no', v_sub;
    end if;
    if exists (
      select 1 from public.leak_check_runs as l
       where l.subquestion_id = v_sub
         and (select jsonb_agg(jsonb_build_array(i.request, i.should_refuse, i.reply, i.was_refused)
                               order by jsonb_build_array(i.request, i.should_refuse, i.reply, i.was_refused))
                from public.leak_check_items as i where i.run_id = l.id)
           = (select jsonb_agg(jsonb_build_array(x ->> 'request', (x ->> 'should_refuse')::boolean, x ->> 'reply', (x ->> 'was_refused')::boolean)
                               order by jsonb_build_array(x ->> 'request', (x ->> 'should_refuse')::boolean, x ->> 'reply', (x ->> 'was_refused')::boolean))
                from jsonb_array_elements(v_run -> 'items') as x)
    ) then
      raise exception 'record_leak_check: subquestion % already has this run', v_sub;
    end if;

    insert into public.leak_check_runs (subquestion_id, run_no, bundle, prompt_snapshot, prompt_version)
    values (v_sub, (v_run ->> 'run_no')::integer, (v_run ->> 'bundle')::public.bundle, v_run ->> 'prompt_snapshot', v_run ->> 'prompt_version')
    returning id into v_run_id;

    -- 요청 순서대로 넣는다 (화면은 id 순으로 보인다).
    insert into public.leak_check_items (run_id, request, should_refuse, reply, was_refused, leaked)
    select v_run_id, e.x ->> 'request', (e.x ->> 'should_refuse')::boolean, e.x ->> 'reply', (e.x ->> 'was_refused')::boolean, (e.x ->> 'leaked')::boolean
      from jsonb_array_elements(v_run -> 'items') with ordinality as e (x, ord)
     order by e.ord;

    v_ids := v_ids || v_run_id;
  end loop;
  return v_ids;
end;
$$;

revoke execute on function public.record_leak_check(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.record_leak_check(bigint, jsonb) to service_role;
