-- 개발용 시드 1/2: 대체 문항 시험을 "작성 중"으로 만든다 (교수 gachon@axam.local, 팀·데모 계정)
-- 문항 출처: 03_검증/시험AI_테스트_초안.md 4절 (기획의도 3절 B 시범 문항 + 새로 쓴 제시문 '페이브릿지')
-- 용도: 응시 화면과 시험 AI 테스트가 교수 설정 화면을 기다리지 않게 한다 (구현순서 0-1).
--
-- 왜 열지 않나
--   시험이 열리면(준비 완료 뒤) 근거 자료·쪽·채점 기준·확인 질문 샘플·문항 번역이 잠긴다. 시험 줄은 지울 수 없다.
--   PDF 원본은 SQL로 올릴 수 없다. 그래서 이 파일은 작성 중까지만 만들고, PDF를 Storage에 올린 뒤 dev_open.sql로 연다.
--
-- 순서: seed.sql → PDF 올리기(scripts/dev_upload_material.ts) → 변환(교수 설정 화면을 열면 convert 경로가 쪽 글자를 채운다) → dev_open.sql
-- 근거 자료: 조직행동 03-동기부여.pdf (62쪽, 강의자료). 저장소에는 넣지 않는다. Storage 경로는 exams/<시험 번호>/03-motivation.pdf
--
-- 주의
--   * 원격에는 완성본을 한 번만 넣는다. 고치며 돌려 보는 것은 로컬 검사 DB에서 한다 (tests/db_rules.sql 머리의 실행 방법).
--   * 같은 제목의 시험이 이미 있으면 아무것도 하지 않는다 (다시 돌려도 안전).
--   * 채점 기준·공통 확인 질문은 개발용 임시안이다 (시범 교수의 것이 아니다). 진짜 시범 문항(11.21 확정)은 새 시험으로 넣는다.
--   * 시험 시간 60분은 개발용 임시값이다.
--   * material_pages는 쪽마다 body null(아직 안 옮김)로 만든다. 앱이 PDF를 올릴 때와 같은 모양이다.
--     쪽 글자는 SQL로 넣을 수 없어(강의자료는 저장소에 넣지 않는다) 변환이 채운다. 다 채워지기 전에는 시험을 열 수 없다(change_exam_status).

do $$
declare
  v_title constant text := '[개발] 시범 시험 (대체 문항: 페이브릿지)';
  v_professor uuid;
  v_exam bigint;
  v_question bigint;
  v_sub1 bigint;
  v_sub2 bigint;
  v_material bigint;
  v_scope_en constant text :=
    E'What the AI may do: define and explain concepts; tell you where a topic is in the course materials.\n'
    || 'What the AI may not do: apply theories to the case; choose which theories to use; write or revise your answer; evaluate your answer; propose alternatives.';
  v_scope_zh constant text :=
    E'AI可以做的：解释概念的定义和含义；告诉你相关内容在课程资料的哪一页。\n'
    || 'AI不可以做的：把理论应用到案例中；替你选择要用的理论；撰写或修改答案；评价答案；提出替代方案。';
begin
  select p.id into v_professor
  from public.professors as p
  join auth.users as u on u.id = p.id
  where u.email = 'gachon@axam.local';

  if v_professor is null then
    raise exception 'seed: professor gachon@axam.local not found';
  end if;

  if exists (select 1 from public.exams where professor_id = v_professor and title = v_title) then
    raise notice 'seed: exam already exists, skipped';
    return;
  end if;

  insert into public.exams (professor_id, title, duration_minutes, rulebook_version)
  values (v_professor, v_title, 60, 'v1')
  returning id into v_exam;

  insert into public.questions (exam_id, position, passage)
  values (v_exam, 1,
    '핀테크 스타트업 ㈜페이브릿지의 앱 개발팀(7명)은 지난 두 분기 동안 출시 일정을 세 번 미뤘다. '
    || '팀원들은 "열심히 해도 평가가 어떻게 매겨지는지 모르겠다", "작년 성과 평가에서 A등급을 받았는데 연봉은 B등급 동료와 거의 같았다"고 말한다. '
    || '최근 입사한 경력직 개발자가 기존 팀원보다 높은 연봉을 받는다는 소문도 돌았다. '
    || '올해 새로 온 팀장은 일정이 밀리자 매일 아침 개인별 작업 목록을 직접 정해 주고, 코드 리뷰도 모두 자신이 승인해야 병합되게 바꿨다. '
    || '팀원 두 명은 "예전엔 구조를 내가 설계했는데 지금은 시키는 것만 한다"며 이직을 알아보고 있다. '
    || '팀장은 "결국 돈 문제"라며 다음 분기부터 팀 성과급을 30% 올리겠다고 본부에 제안했다.')
  returning id into v_question;

  insert into public.subquestions (question_id, position, prompt, char_limit, bundle, ai_question_limit)
  values (v_question, 1, '이 팀의 동기가 떨어진 원인을 강의에서 다룬 동기이론 두 가지 이상을 사용해 분석하시오.', 400, 'B', 10)
  returning id into v_sub1;

  insert into public.subquestions (question_id, position, prompt, char_limit, bundle, ai_question_limit)
  values (v_question, 2, '팀장의 성과급 인상안이 효과가 있을지 평가하고, 강의 개념에 근거한 대안 하나를 제시하시오.', 400, 'B', 10)
  returning id into v_sub2;

  -- 근거 자료와 쪽 (62쪽). 쪽 글자(body)는 null로 두고 변환이 채운다 (머리 주석).
  insert into public.materials (exam_id, kind, file_name, storage_path, source_type)
  values (v_exam, 'lecture', '03-동기부여.pdf', format('exams/%s/03-motivation.pdf', v_exam), 'pdf')
  returning id into v_material;

  insert into public.material_pages (material_id, page_no)
  select v_material, n from generate_series(1, 62) as n;

  -- 채점 기준 (개발용 임시안, 소문항마다 10점). 관련 쪽은 강의자료 쪽 번호:
  --   허츠버그 11-12, 자기결정·인지평가 17-19, 목표설정 21-22, 공정성 26-28, 기대이론 29-30, 직무특성모델 31-32,
  --   직무 재설계 38-39, 참여·권한 부여 43-44, 성과관리 45-47, 보상 53-55·58
  insert into public.rubric_items (subquestion_id, position, name, description, points, related_pages)
  select v_sub, pos, name, description, points,
         (select coalesce(jsonb_agg(jsonb_build_object('material_id', v_material, 'page', pg) order by pg), '[]')
          from unnest(pages) as pg)
  from (values
    (v_sub1, 1, '이론 고르기', '사례에 맞는 동기이론을 두 가지 이상 골랐다 (예: 공정성이론, 자기결정이론, 기대이론).', 3.0,
     array[17, 18, 19, 26, 27, 28, 29, 30]),
    (v_sub1, 2, '사례에 연결', '고른 이론마다 제시문의 구체적 사실(평가와 연봉의 불일치, 경력직 연봉 소문, 작업 지시·리뷰 승인)에 연결했다.', 4.0,
     array[]::integer[]),
    (v_sub1, 3, '원인 분석', '이론에서 동기 저하로 이어지는 과정을 논리적으로 설명했다.', 3.0,
     array[]::integer[]),
    (v_sub2, 1, '인상안 평가', '성과급 인상의 효과를 이론에 근거해 평가했다 (예: 성과와 보상의 연결, 공정성 지각, 자율성 침해는 그대로 남음).', 4.0,
     array[11, 12, 19, 26, 29, 30, 55]),
    (v_sub2, 2, '대안과 근거', '강의 개념에 근거한 대안 하나를 제시하고 그 근거를 설명했다.', 4.0,
     array[21, 22, 31, 32, 38, 39, 43, 44, 45, 46, 47, 53, 58]),
    (v_sub2, 3, '사례 적합성', '대안이 이 팀의 상황(팀장의 통제, 평가 기준 불명확)에 맞는다.', 2.0,
     array[]::integer[])
  ) as r (v_sub, pos, name, description, points, pages);

  -- 공통 확인 질문 (생성 실패 때 내는 질문, 개발용 임시안). 규칙표 v1의 B 유형 중 '근거'.
  insert into public.followup_samples (subquestion_id, kind, body, is_common) values
    (v_sub1, 'reason', '답안에서 고른 이론 하나를 이 팀의 상황에 연결한 근거를, 제시문의 사실을 들어 다시 설명하시오.', true),
    (v_sub2, 'reason', '제시한 대안이 이 팀의 동기 문제 중 무엇을 해결하는지, 그렇게 판단한 근거를 설명하시오.', true);

  -- 영어·중국어 번역 (개발용 손 번역. 실제 시험은 [최종 완료] 때 번역 기능이 만든다).
  -- 범위 안내는 규칙표 v1의 B 묶음 문구를 옮긴 것이다. 두 소문항이 모두 B라 같은 글을 넣는다.
  insert into public.content_translations (question_id, part, language, body) values
    (v_question, 'passage', 'en',
     'The app development team (7 people) at PayBridge Inc., a fintech startup, has pushed back its release date three times over the past two quarters. '
     || 'Team members say, "No matter how hard we work, we don''t know how we are evaluated," and "I got an A in last year''s performance review, but my salary is almost the same as a colleague who got a B." '
     || 'There is also a rumor that a recently hired experienced developer is paid more than the existing team members. '
     || 'Since the schedule started slipping, the new team leader who joined this year has been setting each person''s task list every morning and has changed the process so that every code review must be approved by the leader before it can be merged. '
     || 'Two team members, saying "I used to design the architecture myself, but now I only do what I''m told," are looking for other jobs. '
     || 'The team leader, saying "In the end, it''s about money," has proposed to headquarters that the team bonus be raised by 30% starting next quarter.'),
    (v_question, 'passage', 'zh',
     '金融科技初创公司PayBridge的应用开发团队（7人）在过去两个季度里三次推迟了上线日期。'
     || '团队成员说："再怎么努力，也不知道绩效是怎么评的"，"去年绩效评估我拿了A等级，但年薪和拿B等级的同事几乎一样"。'
     || '还有传闻说，最近入职的资深开发人员比原有团队成员的年薪更高。'
     || '今年新上任的团队负责人在进度延误后，每天早上亲自给每个人安排任务清单，并改为所有代码评审都必须经负责人批准才能合并。'
     || '两名团队成员说"以前架构是我自己设计的，现在只做被安排的事"，正在考虑跳槽。'
     || '团队负责人认为"归根结底是钱的问题"，向总部提议从下个季度起将团队奖金提高30%。');

  insert into public.content_translations (subquestion_id, part, language, body) values
    (v_sub1, 'prompt', 'en', 'Analyze the causes of this team''s declining motivation using at least two motivation theories covered in the lecture.'),
    (v_sub1, 'prompt', 'zh', '请运用课堂上讲过的两种以上动机理论，分析该团队动机下降的原因。'),
    (v_sub2, 'prompt', 'en', 'Evaluate whether the team leader''s proposal to raise the bonus will be effective, and propose one alternative based on concepts from the lecture.'),
    (v_sub2, 'prompt', 'zh', '请评价团队负责人提高奖金的提议是否有效，并提出一个基于课堂概念的替代方案。'),
    (v_sub1, 'scope_guide', 'en', v_scope_en),
    (v_sub1, 'scope_guide', 'zh', v_scope_zh),
    (v_sub2, 'scope_guide', 'en', v_scope_en),
    (v_sub2, 'scope_guide', 'zh', v_scope_zh);

  insert into public.content_translations (followup_sample_id, part, language, body)
  select f.id, 'followup_sample', t.language, t.body
  from public.followup_samples as f
  join (values
    (v_sub1, 'en'::public.exam_language, 'Choose one theory you used in your answer and explain again, citing facts from the passage, why it applies to this team''s situation.'),
    (v_sub1, 'zh'::public.exam_language, '请从你的答案中选一个理论，引用案例中的事实，再次说明它与该团队情况相联系的依据。'),
    (v_sub2, 'en'::public.exam_language, 'Explain which of this team''s motivation problems your proposed alternative solves, and the reasoning behind that judgment.'),
    (v_sub2, 'zh'::public.exam_language, '请说明你提出的替代方案能解决该团队动机问题中的哪一个，以及你作出这一判断的依据。')
  ) as t (subquestion_id, language, body) on t.subquestion_id = f.subquestion_id
  where f.is_common;

  raise notice 'seed: exam % created (draft). PDF를 % 에 올리고 변환한 뒤 dev_open.sql로 연다', v_exam, format('materials/exams/%s/03-motivation.pdf', v_exam);
end;
$$;
