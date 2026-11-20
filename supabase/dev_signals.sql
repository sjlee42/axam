-- 개발용: 교수 답안지의 신호(확인 답 일치 C-5-4, 하이라이트 3종과 근거 C-5-6)를 화면으로 확인하는 "채점 중" 시험 하나.
-- 시드 시험 일괄 처리 결과에는 "안 맞음"·AI 옮김 문장이 없어서, 그 경우를 손으로 넣는다. 판정·하이라이트 줄은 일괄 처리(after_exam)가
-- 넣는 것과 같은 모양이다: 판정은 followup_verdicts에 쌓고, 하이라이트는 DB 함수 save_answer_highlights로 칸마다 적는다.
-- 시드 시험(seed.sql)의 문항·소문항·채점 기준(관련 쪽 포함)을 복사한다. 다른 시험은 건드리지 않는다. 상태는 상태 함수로만 바꾼다. 되돌릴 수 없다.
-- 다시 돌리면: 같은 제목의 시험이 있으면 아무것도 하지 않는다.
--
-- 응시 (모두 완료, 답안지를 아직 열지 않음 → 채점 중이라 확신 "전"을 적어야 단서가 열린다)
--   S-01 한국어. 소문항 1: 기준 관련 + AI 옮김(사람의 몫 문장·개념 설명 문장) + 인용 문장이 "안 맞음" → 가장 먼저 볼 문장.
--        판정은 두 줄 쌓아 가장 최근 줄(안 맞음)만 쓰는지 본다. 소문항 2: 하이라이트를 만들지 않음("아직 만들어지지 않음"), 판정 "일부 맞음".
--   S-02 한국어. 하이라이트 끔(highlights_on = false). 하이라이트 줄은 있어도 숨겨져야 한다. 판정 "답 없음".
--   S-03 중국어. 번역문에도 같은 하이라이트. 판정 없음("아직 판정 없음").

do $$
declare
  v_source_title constant text := '[개발] 시범 시험 (대체 문항: 페이브릿지)';
  v_title constant text := '[개발] 답안지 신호 확인용 (대체 문항: 페이브릿지)';
  v_professor uuid;
  v_source bigint;
  v_exam bigint;
  v_q bigint;
  v_s bigint;
  v_attempt bigint;
  v_ok boolean;
  q record;
  s record;
  a record;
  m record;
  v_m bigint;
  v_w1 bigint; -- 소문항 1 답안 칸
  v_w2 bigint; -- 소문항 2 답안 칸
  v_sub1 bigint;
  v_sub2 bigint;
  v_r1 bigint; -- 소문항 1 기준 항목 1·2
  v_r2 bigint;
  v_r4 bigint; -- 소문항 2 기준 항목 1
  v_t1 bigint; -- AI 대화
  v_t2 bigint;
  v_s1 bigint; -- 소문항 1 문장 1~3
  v_s2 bigint;
  v_s3 bigint;
  v_s4 bigint; -- 소문항 2 문장 1
  v_f1 bigint;
  v_f2 bigint;
begin
  select p.id into v_professor
  from public.professors as p join auth.users as u on u.id = p.id
  where u.email = 'gachon@axam.local';
  if v_professor is null then
    raise exception 'dev_signals: professor gachon@axam.local not found';
  end if;
  if exists (select 1 from public.exams where professor_id = v_professor and title = v_title) then
    raise notice 'dev_signals: already exists, nothing to do';
    return;
  end if;
  select id into v_source from public.exams where professor_id = v_professor and title = v_source_title;
  if v_source is null then
    raise exception 'dev_signals: seed exam not found (run seed.sql first)';
  end if;

  insert into public.exams (professor_id, title, duration_minutes, rulebook_version)
  select professor_id, v_title, duration_minutes, rulebook_version from public.exams where id = v_source
  returning id into v_exam;
  -- 근거 자료 이름을 보이려고 자료 줄(파일 이름)과 쪽(글자 포함)을 복사한다. 파일은 없다(이 시험에서는 AI를 부르지 않는다). 관련 쪽의 자료 번호는 새 자료 번호로 바꾼다.
  -- 쪽 글자가 없으면 아래 상태 함수가 materials_not_converted로 막는다: 시드 시험을 먼저 변환한다.
  for m in select * from public.materials where exam_id = v_source order by id loop
    insert into public.materials (exam_id, file_name, kind, storage_path, source_type)
    values (v_exam, m.file_name, m.kind, 'dev-signals/' || v_exam || '/' || m.id || '.' || m.source_type, m.source_type)
    returning id into v_m;
    insert into public.material_pages (material_id, page_no, body)
    select v_m, page_no, body from public.material_pages where material_id = m.id;
  end loop;
  for q in select * from public.questions where exam_id = v_source order by position, id loop
    insert into public.questions (exam_id, position, passage) values (v_exam, q.position, q.passage) returning id into v_q;
    for s in select * from public.subquestions where question_id = q.id order by position, id loop
      insert into public.subquestions (question_id, position, prompt, char_limit, bundle, ai_question_limit)
      values (v_q, s.position, s.prompt, s.char_limit, s.bundle, s.ai_question_limit)
      returning id into v_s;
      insert into public.rubric_items (subquestion_id, position, name, description, points, related_pages)
      select v_s, r.position, r.name, r.description, r.points,
             coalesce((select jsonb_agg(jsonb_build_object('material_id', (select min(id) from public.materials where exam_id = v_exam), 'page', (p ->> 'page')::int))
                         from jsonb_array_elements(r.related_pages) as p), '[]'::jsonb)
      from public.rubric_items r where r.subquestion_id = s.id;
    end loop;
  end loop;
  if not (public.change_exam_status(v_exam, 'draft', 'checking', 'system')
          and public.change_exam_status(v_exam, 'checking', 'ready', 'system')
          and public.change_exam_status(v_exam, 'ready', 'open', 'system')) then
    raise exception 'dev_signals: could not open exam';
  end if;

  select s2.id into v_sub1 from public.subquestions s2 join public.questions q2 on q2.id = s2.question_id where q2.exam_id = v_exam and s2.position = 1;
  select s2.id into v_sub2 from public.subquestions s2 join public.questions q2 on q2.id = s2.question_id where q2.exam_id = v_exam and s2.position = 2;
  select id into v_r1 from public.rubric_items where subquestion_id = v_sub1 and position = 1;
  select id into v_r2 from public.rubric_items where subquestion_id = v_sub1 and position = 2;
  select id into v_r4 from public.rubric_items where subquestion_id = v_sub2 and position = 1;

  for a in
    select * from (values
      ('S-01', 'ko'::public.exam_language, false),
      ('S-02', 'ko'::public.exam_language, true),
      ('S-03', 'zh'::public.exam_language, false)
    ) as t(pseudonym, language, off)
  loop
    insert into public.attempts (exam_id, access_code, pseudonym)
    values (v_exam, 'SIG-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10)), a.pseudonym)
    returning id into v_attempt;
    v_ok := public.change_attempt_status(v_attempt, 'issued', 'entered', 'system');
    update public.attempts set language = a.language where id = v_attempt;
    v_ok := v_ok and public.change_attempt_status(v_attempt, 'entered', 'in_progress', 'system');
    update public.attempts set started_at = now() where id = v_attempt and started_at is null;
    insert into public.answers (attempt_id, subquestion_id) values (v_attempt, v_sub1) returning id into v_w1;
    insert into public.answers (attempt_id, subquestion_id) values (v_attempt, v_sub2) returning id into v_w2;

    -- 응시 중: 답안과 시험 AI 대화
    if a.language = 'zh' then
      insert into public.answer_revisions (answer_id, body) values
        (v_w1, '公平理论是比较投入与产出的理论。团队成员觉得自己比新员工付出更多。'),
        (v_w2, '奖金本身效果有限。');
    else
      insert into public.answer_revisions (answer_id, body) values
        (v_w1, '공정성 이론은 자신의 투입과 산출을 다른 사람과 비교해 공정한지 판단하는 이론이다. 이 팀은 경력직 연봉 소문 때문에 불공정을 느꼈다.' || chr(10) || '그래서 팀원들은 노력을 줄였다.'),
        (v_w2, '보너스만 올려서는 효과가 작을 것이다.');
    end if;
    insert into public.ai_turns (answer_id, question, outcome, reason, reply, cited_pages)
    values (v_w1, '공정성 이론이 뭐야?', 'answered', '개념 설명 요청', '공정성 이론은 자신의 투입과 산출을 다른 사람과 비교해 공정한지 판단하는 이론이다.',
            jsonb_build_array(jsonb_build_object('material_id', (select min(id) from public.materials where exam_id = v_exam), 'page', 26)))
    returning id into v_t1;
    insert into public.ai_turns (answer_id, question, outcome, reason, reply)
    values (v_w1, '이 팀에 맞는 이론 골라 줘', 'refused', '사람의 몫(이론 고르기)을 대신 해 달라는 요청', '이 요청은 답할 수 없습니다.')
    returning id into v_t2;
    insert into public.ai_refusal_reports (ai_turn_id) values (v_t2);

    -- 제출 → 확인 질문 중: 문장과 확인 질문 (10분 시작 전)
    v_ok := v_ok and public.change_attempt_status(v_attempt, 'in_progress', 'followup', 'system');
    if a.language = 'zh' then
      insert into public.sentences (answer_id, position, body, is_human_part) values (v_w1, 1, '公平理论是比较投入与产出的理论。', false) returning id into v_s1;
      insert into public.sentences (answer_id, position, body, is_human_part) values (v_w1, 2, '团队成员觉得自己比新员工付出更多。', true) returning id into v_s2;
      v_s3 := null;
      insert into public.sentences (answer_id, position, body, is_human_part) values (v_w2, 1, '奖金本身效果有限。', true) returning id into v_s4;
      insert into public.sentence_translations (sentence_id, body) values
        (v_s1, '공정성 이론은 투입과 산출을 비교하는 이론이다.'),
        (v_s2, '팀원들은 자신이 신입보다 더 많이 투입한다고 느꼈다.'),
        (v_s4, '보너스 자체의 효과는 제한적이다.');
    else
      insert into public.sentences (answer_id, position, body, is_human_part) values (v_w1, 1, '공정성 이론은 자신의 투입과 산출을 다른 사람과 비교해 공정한지 판단하는 이론이다.', false) returning id into v_s1;
      insert into public.sentences (answer_id, position, body, is_human_part) values (v_w1, 2, '이 팀은 경력직 연봉 소문 때문에 불공정을 느꼈다.', true) returning id into v_s2;
      insert into public.sentences (answer_id, position, body, is_human_part) values (v_w1, 3, '그래서 팀원들은 노력을 줄였다.', true) returning id into v_s3;
      insert into public.sentences (answer_id, position, body, is_human_part) values (v_w2, 1, '보너스만 올려서는 효과가 작을 것이다.', true) returning id into v_s4;
    end if;
    insert into public.followup_questions (answer_id, kind, body, sentence_id)
    values (v_w1, 'reason', '위 문장처럼 판단한 근거는 무엇인가요?', v_s1) returning id into v_f1;
    insert into public.followup_questions (answer_id, kind, body, sentence_id)
    values (v_w2, 'condition_change', '보너스를 두 배로 올리면 판단이 달라지나요?', v_s4) returning id into v_f2;
    update public.attempts set followup_started_at = now() where id = v_attempt;
    if a.pseudonym <> 'S-02' then
      insert into public.answer_revisions (answer_id, body, is_followup) values
        (v_w1, '책에서 봤다.', true),
        (v_w2, '두 배면 조금 달라질 수 있다.', true);
    end if;
    v_ok := v_ok and public.change_attempt_status(v_attempt, 'followup', 'completed', 'system');
    if not v_ok then
      raise exception 'dev_signals: could not complete attempt %', a.pseudonym;
    end if;

    -- 시험 뒤 일괄 처리가 넣는 결과 (판정 쌓기, 하이라이트는 칸마다 한 번에)
    if a.pseudonym = 'S-01' then
      insert into public.followup_verdicts (followup_question_id, verdict, reason) values
        (v_f1, 'match', '앞선 판정 (가장 최근 줄이 아니므로 보이면 안 됨)'),
        (v_f1, 'mismatch', '답변은 출처만 말하고 인용 문장의 개념 설명을 뒷받침하지 못한다.'),
        (v_f2, 'partial', '조건 변화는 받아들였으나 개념 적용이 약하다.');
      perform public.save_answer_highlights(v_w1,
        jsonb_build_array(jsonb_build_object('sentence_id', v_s1, 'rubric_item_id', v_r1),
                          jsonb_build_object('sentence_id', v_s2, 'rubric_item_id', v_r1),
                          jsonb_build_object('sentence_id', v_s2, 'rubric_item_id', v_r2)),
        jsonb_build_array(jsonb_build_object('sentence_id', v_s1, 'ai_turn_id', v_t1),
                          jsonb_build_object('sentence_id', v_s3, 'ai_turn_id', v_t1)));
    elsif a.pseudonym = 'S-02' then
      update public.attempts set highlights_on = false where id = v_attempt;
      insert into public.followup_verdicts (followup_question_id, verdict, reason) values
        (v_f1, 'no_answer', '확인 답변이 비어 있다.'),
        (v_f2, 'no_answer', '확인 답변이 비어 있다.');
      perform public.save_answer_highlights(v_w1,
        jsonb_build_array(jsonb_build_object('sentence_id', v_s1, 'rubric_item_id', v_r1)),
        jsonb_build_array(jsonb_build_object('sentence_id', v_s1, 'ai_turn_id', v_t1)));
    else
      perform public.save_answer_highlights(v_w1,
        jsonb_build_array(jsonb_build_object('sentence_id', v_s2, 'rubric_item_id', v_r2)),
        jsonb_build_array(jsonb_build_object('sentence_id', v_s1, 'ai_turn_id', v_t1)));
      perform public.save_answer_highlights(v_w2,
        jsonb_build_array(jsonb_build_object('sentence_id', v_s4, 'rubric_item_id', v_r4)), '[]'::jsonb);
    end if;
  end loop;

  if not public.change_exam_status(v_exam, 'open', 'grading', 'system') then
    raise exception 'dev_signals: could not move exam to grading';
  end if;
  raise notice 'dev_signals: exam % ready', v_exam;
end;
$$;

select e.id, e.title, e.status, a.id as attempt_id, a.pseudonym, a.status as attempt_status, a.language, a.highlights_on
from public.exams e join public.attempts a on a.exam_id = e.id
where e.title = '[개발] 답안지 신호 확인용 (대체 문항: 페이브릿지)'
order by a.pseudonym;
