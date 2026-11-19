-- 개발용 시드 1/2: 대체 문항 시험을 "작성 중"으로 만든다 (교수 gachon@axam.local, 팀·데모 계정)
-- 문항 출처: 03_검증/시험AI_테스트_초안.md 4절 (기획의도 3절 B 시범 문항 + 새로 쓴 제시문 '페이브릿지')
-- 용도: 응시 화면과 시험 AI 테스트가 교수 설정 화면을 기다리지 않게 한다 (구현순서 0-1).
--
-- 왜 열지 않나
--   시험이 열리면(준비 완료 뒤) 근거 자료·쪽·채점 기준·확인 질문 샘플·문항 번역이 잠긴다. 시험 줄은 지울 수 없다.
--   근거 자료 PDF가 아직 없으므로 이 파일은 작성 중까지만 만든다. PDF·쪽·번역을 넣은 뒤 dev_open.sql로 연다.
--
-- 주의
--   * 원격에는 완성본을 한 번만 넣는다. 고치며 돌려 보는 것은 로컬 검사 DB에서 한다 (tests/db_rules.sql 머리의 실행 방법).
--   * 같은 제목의 시험이 이미 있으면 아무것도 하지 않는다 (다시 돌려도 안전).
--   * 채점 기준·공통 확인 질문은 개발용 임시안이다 (시범 교수의 것이 아니다). 진짜 시범 문항(11.21 확정)은 새 시험으로 넣는다.
--   * 시험 시간 60분은 개발용 임시값이다.
--   * material_pages.body(쪽 글자)는 비워 둔다: 시험 AI는 PDF 전체를 받고, 쪽 글자를 읽는 기능(도구 검색)은 아직 없다.
--     도구 검색을 붙이면 새 시험에서 쓴다.

do $$
declare
  v_title constant text := '[개발] 시범 시험 (대체 문항: 페이브릿지)';
  v_professor uuid;
  v_exam bigint;
  v_question bigint;
  v_sub1 bigint;
  v_sub2 bigint;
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

  -- 채점 기준 (개발용 임시안, 소문항마다 10점). 관련 쪽은 비워 둔다. 채우려면 근거 자료를 넣은 뒤, dev_open 전에.
  insert into public.rubric_items (subquestion_id, position, name, description, points) values
    (v_sub1, 1, '이론 고르기', '사례에 맞는 동기이론을 두 가지 이상 골랐다 (예: 공정성이론, 자기결정이론, 기대이론).', 3),
    (v_sub1, 2, '사례에 연결', '고른 이론마다 제시문의 구체적 사실(평가와 연봉의 불일치, 경력직 연봉 소문, 작업 지시·리뷰 승인)에 연결했다.', 4),
    (v_sub1, 3, '원인 분석', '이론에서 동기 저하로 이어지는 과정을 논리적으로 설명했다.', 3),
    (v_sub2, 1, '인상안 평가', '성과급 인상의 효과를 이론에 근거해 평가했다 (예: 성과와 보상의 연결, 공정성 지각, 자율성 침해는 그대로 남음).', 4),
    (v_sub2, 2, '대안과 근거', '강의 개념에 근거한 대안 하나를 제시하고 그 근거를 설명했다.', 4),
    (v_sub2, 3, '사례 적합성', '대안이 이 팀의 상황(팀장의 통제, 평가 기준 불명확)에 맞는다.', 2);

  -- 공통 확인 질문 (생성 실패 때 내는 질문, 개발용 임시안). 규칙표 v1의 B 유형 중 '근거'.
  insert into public.followup_samples (subquestion_id, kind, body, is_common) values
    (v_sub1, 'reason', '답안에서 고른 이론 하나를 이 팀의 상황에 연결한 근거를, 제시문의 사실을 들어 다시 설명하시오.', true),
    (v_sub2, 'reason', '제시한 대안이 이 팀의 동기 문제 중 무엇을 해결하는지, 그렇게 판단한 근거를 설명하시오.', true);

  raise notice 'seed: exam % created (draft). 근거 자료·쪽·번역을 넣은 뒤 dev_open.sql로 연다', v_exam;
end;
$$;
