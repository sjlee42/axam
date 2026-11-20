-- 개발용: 하이라이트 켬·끔 나누기(C-5 3)를 확인하는 "채점 중" 시험 하나. 답안지를 아직 아무도 열지 않은 상태로 만든다.
-- 시드 시험(seed.sql)의 문항·소문항·채점 기준을 복사해 새 시험을 만들고, 열고, 분량이 다른 응시 5개를 완료한 뒤 "채점 중"으로 넘긴다.
-- 나누기는 분량(답안 문장 글자 수 합)으로 짝짓기 때문에 답안 문장도 넣는다 (제출 뒤 = 확인 질문 중에 나눈다, sentences_stage).
-- 시드 시험·채점 확인용 시험(dev_grading.sql)은 건드리지 않는다. 상태는 상태 함수로만 바꾼다. 되돌릴 수 없다.
-- 다시 돌리면: 같은 제목의 시험이 있으면 아무것도 하지 않는다.

do $$
declare
  v_source_title constant text := '[개발] 시범 시험 (대체 문항: 페이브릿지)';
  v_title constant text := '[개발] 나눠 채점 확인용 (대체 문항: 페이브릿지)';
  v_professor uuid;
  v_source bigint;
  v_exam bigint;
  v_q bigint;
  v_s bigint;
  v_attempt bigint;
  v_answer bigint;
  q record;
  s record;
  a record;
  v_ok boolean;
begin
  select p.id into v_professor
  from public.professors as p join auth.users as u on u.id = p.id
  where u.email = 'gachon@axam.local';
  if v_professor is null then
    raise exception 'dev_split: professor gachon@axam.local not found';
  end if;
  if exists (select 1 from public.exams where professor_id = v_professor and title = v_title) then
    raise notice 'dev_split: already exists, nothing to do';
    return;
  end if;
  select id into v_source from public.exams where professor_id = v_professor and title = v_source_title;
  if v_source is null then
    raise exception 'dev_split: seed exam not found (run seed.sql first)';
  end if;

  insert into public.exams (professor_id, title, duration_minutes, rulebook_version)
  select professor_id, v_title, duration_minutes, rulebook_version from public.exams where id = v_source
  returning id into v_exam;
  for q in select * from public.questions where exam_id = v_source order by position, id loop
    insert into public.questions (exam_id, position, passage) values (v_exam, q.position, q.passage) returning id into v_q;
    for s in select * from public.subquestions where question_id = q.id order by position, id loop
      insert into public.subquestions (question_id, position, prompt, char_limit, bundle, ai_question_limit)
      values (v_q, s.position, s.prompt, s.char_limit, s.bundle, s.ai_question_limit)
      returning id into v_s;
      insert into public.rubric_items (subquestion_id, position, name, description, points, related_pages)
      select v_s, position, name, description, points, '[]'::jsonb from public.rubric_items where subquestion_id = s.id;
    end loop;
  end loop;
  if not (public.change_exam_status(v_exam, 'draft', 'checking', 'system')
          and public.change_exam_status(v_exam, 'checking', 'ready', 'system')
          and public.change_exam_status(v_exam, 'ready', 'open', 'system')) then
    raise exception 'dev_split: could not open exam';
  end if;

  -- 응시 5개: 소문항 1에 분량이 다른 답 하나씩 (홀수라 마지막 하나는 무작위 쪽)
  for a in
    select * from (values
      ('H-01', '공정성이론으로 설명한다.'),
      ('H-02', '공정성이론으로 보면 팀원들은 경력직과 비교해 불공정을 느꼈다. 그래서 동기가 떨어졌다.'),
      ('H-03', '기대이론의 수단성이 낮다. 열심히 해도 보상으로 이어진다고 믿지 못한다. 평가 기준이 불투명하기 때문이다.'),
      ('H-04', '자기결정이론으로 보면 자율성이 침해되었다. 팀장이 할 일을 매일 정해 준다. 공정성이론으로 보면 연봉 차이가 불공정하게 느껴진다. 두 원인이 겹쳐 동기가 떨어졌다.'),
      ('H-05', '동기 저하.')
    ) as t(pseudonym, body)
  loop
    insert into public.attempts (exam_id, access_code, pseudonym)
    values (v_exam, 'SPLIT-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10)), a.pseudonym)
    returning id into v_attempt;
    v_ok := public.change_attempt_status(v_attempt, 'issued', 'entered', 'system');
    update public.attempts set language = 'ko' where id = v_attempt;
    v_ok := v_ok and public.change_attempt_status(v_attempt, 'entered', 'in_progress', 'system');
    insert into public.answers (attempt_id, subquestion_id)
    select v_attempt, s2.id from public.subquestions s2 join public.questions q2 on q2.id = s2.question_id where q2.exam_id = v_exam;
    select w.id into v_answer
    from public.answers w join public.subquestions s2 on s2.id = w.subquestion_id
    where w.attempt_id = v_attempt and s2.position = 1;
    insert into public.answer_revisions (answer_id, body) values (v_answer, a.body);
    v_ok := v_ok and public.change_attempt_status(v_attempt, 'in_progress', 'followup', 'system');
    insert into public.sentences (answer_id, position, body) values (v_answer, 1, a.body);
    update public.attempts set followup_started_at = now() where id = v_attempt;
    v_ok := v_ok and public.change_attempt_status(v_attempt, 'followup', 'completed', 'system');
    if not v_ok then
      raise exception 'dev_split: could not complete attempt %', a.pseudonym;
    end if;
  end loop;

  if not public.change_exam_status(v_exam, 'open', 'grading', 'system') then
    raise exception 'dev_split: could not move exam to grading';
  end if;
  raise notice 'dev_split: exam % ready for split', v_exam;
end;
$$;

select e.id, e.title, e.status, a.pseudonym, a.status as attempt_status, a.highlights_on
from public.exams e join public.attempts a on a.exam_id = e.id
where e.title = '[개발] 나눠 채점 확인용 (대체 문항: 페이브릿지)'
order by a.pseudonym;
