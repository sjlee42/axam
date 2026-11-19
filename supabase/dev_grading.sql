-- 개발용: 교수 답안지(S5) 점수 넣기를 확인하는 "채점 중" 시험 하나 (구현순서 C-5 1).
-- 시드 시험(seed.sql)의 문항·소문항·채점 기준을 그대로 복사해 새 시험을 만들고, 열고, 응시 3개를 진행한 뒤 "채점 중"으로 넘긴다.
-- 시드 시험(응시 코드 DEV-01~06)은 건드리지 않는다. 상태는 상태 함수로만 바꾼다 (서버 규칙 8). 되돌릴 수 없다.
--
-- 응시 3개 (가명)
--   G-01 완료: 소문항 둘 다 답함
--   G-02 완료: 소문항 1만 답하고 2는 빈 답안
--   G-03 응시 중에 멈춤: 시험이 채점 중이어도 응시가 완료가 아니라 점수 칸이 잠겨야 한다
-- 개발용이라 빠진 것: 근거 자료(채점 기준의 관련 쪽은 비움), 확인 질문·문장 나누기, 실명 대응표.
-- 다시 돌리면: 같은 제목의 시험이 있으면 아무것도 하지 않는다.

do $$
declare
  v_source_title constant text := '[개발] 시범 시험 (대체 문항: 페이브릿지)';
  v_title constant text := '[개발] 채점 확인용 (대체 문항: 페이브릿지)';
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
    raise exception 'dev_grading: professor gachon@axam.local not found';
  end if;

  if exists (select 1 from public.exams where professor_id = v_professor and title = v_title) then
    raise notice 'dev_grading: already exists, nothing to do';
    return;
  end if;

  select id into v_source from public.exams where professor_id = v_professor and title = v_source_title;
  if v_source is null then
    raise exception 'dev_grading: seed exam not found (run seed.sql first)';
  end if;

  -- 시험·문항·소문항·채점 기준 복사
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
    raise exception 'dev_grading: could not open exam';
  end if;

  -- 응시 진행: 입장 → 언어 → 응시 중 → 답안 줄 → (G-01·02만) 확인 질문 → 완료
  for a in
    select * from (values
      ('G-01', 1, '공정성 이론으로 보면 A등급을 받은 팀원이 B등급 동료와 같은 연봉을 받아 불공정을 느꼈다. 자기결정성 이론으로 보면 팀장이 매일 할 일을 정해 자율성이 낮아졌다.', true),
      ('G-01', 2, '성과급 인상은 평가 기준이 불명확한 문제를 그대로 두므로 효과가 작다. 대안으로 평가 기준을 공개하고 설계 권한을 팀원에게 돌려준다.', true),
      ('G-02', 1, '기대이론으로 보면 노력해도 보상이 달라지지 않는다고 느껴 수단성이 낮아졌다.', true),
      ('G-02', 2, '', true),
      ('G-03', 1, '작성 중인 답안입니다.', false)
    ) as t(pseudonym, sub_position, body, finished)
    order by pseudonym, sub_position
  loop
    select id into v_attempt from public.attempts where exam_id = v_exam and pseudonym = a.pseudonym;
    if v_attempt is null then
      insert into public.attempts (exam_id, access_code, pseudonym)
      values (v_exam, 'GRADE-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10)), a.pseudonym)
      returning id into v_attempt;
      v_ok := public.change_attempt_status(v_attempt, 'issued', 'entered', 'system');
      update public.attempts set language = 'ko' where id = v_attempt;
      v_ok := v_ok and public.change_attempt_status(v_attempt, 'entered', 'in_progress', 'system');
      if not v_ok then
        raise exception 'dev_grading: could not start attempt %', a.pseudonym;
      end if;
      insert into public.answers (attempt_id, subquestion_id)
      select v_attempt, s2.id from public.subquestions s2 join public.questions q2 on q2.id = s2.question_id where q2.exam_id = v_exam;
    end if;

    select w.id into v_answer
    from public.answers w join public.subquestions s2 on s2.id = w.subquestion_id
    where w.attempt_id = v_attempt and s2.position = a.sub_position;
    insert into public.answer_revisions (answer_id, body) values (v_answer, a.body);
  end loop;

  for v_attempt in select id from public.attempts where exam_id = v_exam and pseudonym in ('G-01', 'G-02') loop
    v_ok := public.change_attempt_status(v_attempt, 'in_progress', 'followup', 'system');
    update public.attempts set followup_started_at = now() where id = v_attempt;
    v_ok := v_ok and public.change_attempt_status(v_attempt, 'followup', 'completed', 'system');
    if not v_ok then
      raise exception 'dev_grading: could not complete attempt %', v_attempt;
    end if;
  end loop;

  if not public.change_exam_status(v_exam, 'open', 'grading', 'system') then
    raise exception 'dev_grading: could not move exam to grading';
  end if;
  raise notice 'dev_grading: exam % ready for grading', v_exam;
end;
$$;

select e.id, e.title, e.status, a.pseudonym, a.status as attempt_status
from public.exams e join public.attempts a on a.exam_id = e.id
where e.title = '[개발] 채점 확인용 (대체 문항: 페이브릿지)'
order by a.pseudonym;
