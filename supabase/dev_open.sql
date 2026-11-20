-- 개발용 시드 2/2: 시드 시험을 열고 개발용 응시 코드 3개를 발급한다.
-- 열면 근거 자료·쪽·채점 기준·확인 질문 샘플·문항 번역이 잠기고 되돌릴 수 없다. 그래서 다 들어갔는지 먼저 확인하고,
-- 하나라도 없으면 아무것도 바꾸지 않고 멈춘다.
--
-- 열기 전에 있어야 하는 것
--   1. 근거 자료(materials) 1개 이상 + 각 자료의 쪽(material_pages) + 모든 쪽의 글자(body, 변환 끝) + Storage materials 칸의 원본
--      (글자가 없는 쪽이 있으면 change_exam_status가 materials_not_converted로 막는다. 여기서는 무엇이 빠졌는지 함께 알리려고 먼저 본다)
--   2. 소문항마다 채점 기준 항목 1개 이상, 공통 확인 질문(is_common) 1개 이상
--   3. 영어·중국어 번역(content_translations): 제시문, 소문항 질문, 범위 안내, 공통 확인 질문
--      (공통 질문은 Claude 장애 때 쓰므로 그때 번역할 수 없다. 범위 안내는 응시 화면이 보여 준다)
-- 상태는 상태 함수로만 바꾼다 (서버 규칙 8). 응시 코드는 실명 대응표 없이 발급한다 (개발용).
-- 다시 돌리면: 이미 열렸고 코드가 있으면 아무것도 하지 않는다.

do $$
declare
  v_title constant text := '[개발] 시범 시험 (대체 문항: 페이브릿지)';
  v_exam bigint;
  v_status public.exam_status;
  v_missing text[] := '{}';
  v_lang public.exam_language;
  i integer;
begin
  select e.id, e.status into v_exam, v_status
  from public.exams as e
  join auth.users as u on u.id = e.professor_id
  where u.email = 'gachon@axam.local' and e.title = v_title;

  if v_exam is null then
    raise exception 'dev_open: seed exam not found (run seed.sql first)';
  end if;

  if v_status = 'open' then
    if exists (select 1 from public.attempts where exam_id = v_exam) then
      raise notice 'dev_open: exam % already open with codes, skipped', v_exam;
      return;
    end if;
  elsif v_status <> 'draft' then
    raise exception 'dev_open: exam % is %, expected draft', v_exam, v_status;
  else
    -- 1. 근거 자료와 쪽
    if not exists (select 1 from public.materials where exam_id = v_exam) then
      v_missing := array_append(v_missing, 'materials');
    end if;
    if exists (select 1 from public.materials m where m.exam_id = v_exam
               and not exists (select 1 from public.material_pages p where p.material_id = m.id)) then
      v_missing := array_append(v_missing, 'material_pages');
    end if;
    if exists (select 1 from public.materials m join public.material_pages p on p.material_id = m.id
               where m.exam_id = v_exam and p.body is null) then
      v_missing := array_append(v_missing, 'material text (변환)');
    end if;
    if exists (select 1 from public.materials m where m.exam_id = v_exam
               and not exists (select 1 from storage.objects o where o.bucket_id = 'materials' and o.name = m.storage_path)) then
      v_missing := array_append(v_missing, 'storage file');
    end if;

    -- 2. 소문항마다 채점 기준·공통 확인 질문
    if exists (select 1 from public.subquestions s join public.questions q on q.id = s.question_id
               where q.exam_id = v_exam
                 and not exists (select 1 from public.rubric_items r where r.subquestion_id = s.id)) then
      v_missing := array_append(v_missing, 'rubric_items');
    end if;
    if exists (select 1 from public.subquestions s join public.questions q on q.id = s.question_id
               where q.exam_id = v_exam
                 and not exists (select 1 from public.followup_samples f where f.subquestion_id = s.id and f.is_common)) then
      v_missing := array_append(v_missing, 'common followup_samples');
    end if;

    -- 3. 영어·중국어 번역
    foreach v_lang in array array['en', 'zh']::public.exam_language[] loop
      if exists (select 1 from public.questions q where q.exam_id = v_exam
                 and not exists (select 1 from public.content_translations t
                                 where t.question_id = q.id and t.part = 'passage' and t.language = v_lang))
         or exists (select 1 from public.subquestions s join public.questions q on q.id = s.question_id
                    where q.exam_id = v_exam
                      and (not exists (select 1 from public.content_translations t
                                       where t.subquestion_id = s.id and t.part = 'prompt' and t.language = v_lang)
                        or not exists (select 1 from public.content_translations t
                                       where t.subquestion_id = s.id and t.part = 'scope_guide' and t.language = v_lang)))
         or exists (select 1 from public.followup_samples f
                    join public.subquestions s on s.id = f.subquestion_id
                    join public.questions q on q.id = s.question_id
                    where q.exam_id = v_exam and f.is_common
                      and not exists (select 1 from public.content_translations t
                                      where t.followup_sample_id = f.id and t.part = 'followup_sample' and t.language = v_lang)) then
        v_missing := array_append(v_missing, format('translations (%s)', v_lang));
      end if;
    end loop;

    if cardinality(v_missing) > 0 then
      raise exception 'dev_open: exam % not opened, missing: %', v_exam, array_to_string(v_missing, ', ');
    end if;

    if not (public.change_exam_status(v_exam, 'draft', 'checking', 'system')
            and public.change_exam_status(v_exam, 'checking', 'ready', 'system')
            and public.change_exam_status(v_exam, 'ready', 'open', 'system')) then
      raise exception 'dev_open: could not open exam %', v_exam;
    end if;
  end if;

  -- 개발용 응시 코드 3개 (12자. 서버가 만드는 코드와 같은 길이 조건)
  for i in 1..3 loop
    insert into public.attempts (exam_id, access_code, pseudonym)
    values (v_exam, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)), format('DEV-%s', lpad(i::text, 2, '0')));
  end loop;
  raise notice 'dev_open: exam % open, 3 codes issued', v_exam;
end;
$$;

-- 확인: 시드 시험과 응시 코드
select e.id as exam_id, e.status, a.pseudonym, a.access_code
from public.exams as e
left join public.attempts as a on a.exam_id = e.id
where e.title = '[개발] 시범 시험 (대체 문항: 페이브릿지)'
order by a.pseudonym;
