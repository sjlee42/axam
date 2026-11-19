-- DB 규칙 검사: "DB가 직접 막는 것"이 실제로 막히는지, 막지 말아야 할 것은 받는지 한 번에 확인한다.
-- 기준: 01_기획/데이터구조.md "DB가 직접 막는 것"·"권한" · docs/구현순서.md 0-6
-- 마이그레이션을 더할 때마다 빈 로컬 DB에서 다시 돌린다. 원격 DB에는 절대 돌리지 않는다 (검사용 줄이 쌓이고 지울 수 없다).
--
-- 실행 (macOS, Postgres 16. 앱 저장소 맨 위에서, zsh)
--   B=/opt/homebrew/opt/postgresql@16/bin; D=$(mktemp -d)/pg
--   $B/initdb -D $D -U postgres -E UTF8 --locale=C >/dev/null
--   $B/pg_ctl -D $D -o "-p 55432 -k ''" -l $D.log start      # 소켓 경로가 길다는 오류를 피해 TCP만 쓴다
--   p(){ $B/psql -h 127.0.0.1 -p 55432 -U postgres -q -v ON_ERROR_STOP=1 "$@"; }
--   p -f supabase/tests/00_local_base.sql
--   for f in supabase/migrations/*.sql; do p -f $f; done
--   p -f supabase/tests/db_rules.sql                          # 끝에 "ALL PASSED (n)"이 나오면 통과
--   zsh supabase/tests/ai_limit_concurrency.sh 55432           # 질문 횟수 동시성 (연결 두 개가 필요해 따로 둔다)
--   $B/pg_ctl -D $D stop; rm -rf ${D:h}
--
-- 읽는 법
--   * PASS 줄이 검사 하나다. 하나라도 틀리면 FAIL을 내고 그 자리에서 멈춘다 (ON_ERROR_STOP).
--   * "막혀야 하는 것"은 오류 문구까지 맞아야 통과다. 다른 이유(오타 등)로 난 오류는 FAIL이다.
--   * 줄 번호(id)를 박지 않는다. 실패한 insert도 번호를 쓰므로, 줄은 응시 코드·시험 제목으로 찾는다.
--   * 서버가 하는 쓰기는 서버 열쇠(service_role)로, 교수 읽기는 authenticated + 로그인 id로 돌린다.

\set ON_ERROR_STOP 1
\o /dev/null
set client_min_messages = notice;

-- ============================================================
-- 검사 도구 (이 연결에서만 있는 임시 함수)
-- ============================================================

create temp table results (label text, detail text);

-- 막혀야 한다: 오류가 나고, 오류 문구가 p_pattern에 맞아야 통과
create function pg_temp.check_error(p_label text, p_sql text, p_pattern text,
                                    p_role text default 'service_role', p_uid text default null)
returns void language plpgsql as $$
declare
  v_err text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when others then
    v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null then
    raise exception 'FAIL [%] 막혀야 하는데 통과됨', p_label;
  end if;
  if v_err !~* p_pattern then
    raise exception 'FAIL [%] 다른 이유로 막힘: %', p_label, v_err;
  end if;
  insert into results values (p_label, v_err);
  raise notice 'PASS [%] 막힘: %', p_label, v_err;
end;
$$;

-- 받아야 한다: 오류 없이 끝나야 통과
create function pg_temp.check_ok(p_label text, p_sql text,
                                 p_role text default 'service_role', p_uid text default null)
returns void language plpgsql as $$
declare
  v_err text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when others then
    v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is not null then
    raise exception 'FAIL [%] 받아야 하는데 막힘: %', p_label, v_err;
  end if;
  insert into results values (p_label, 'ok');
  raise notice 'PASS [%] 받음', p_label;
end;
$$;

-- 값이 같아야 한다: p_sql의 첫 칸이 p_expected와 같아야 통과
create function pg_temp.check_value(p_label text, p_sql text, p_expected text,
                                    p_role text default 'service_role', p_uid text default null)
returns void language plpgsql as $$
declare
  v_val text;
  v_err text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql into v_val;
  exception when others then
    v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is not null then
    raise exception 'FAIL [%] 오류: %', p_label, v_err;
  end if;
  if v_val is distinct from p_expected then
    raise exception 'FAIL [%] 기대 %, 실제 %', p_label, p_expected, v_val;
  end if;
  insert into results values (p_label, v_val);
  raise notice 'PASS [%] = %', p_label, v_val;
end;
$$;

-- 줄 찾기
create function pg_temp.exam(p_title text) returns bigint language sql as
$$ select id from public.exams where title = p_title $$;
create function pg_temp.sub(p_title text) returns bigint language sql as
$$ select s.id from public.subquestions s join public.questions q on q.id = s.question_id
   join public.exams e on e.id = q.exam_id where e.title = p_title $$;
create function pg_temp.att(p_code text) returns bigint language sql as
$$ select id from public.attempts where access_code = p_code $$;
create function pg_temp.ans(p_code text) returns bigint language sql as
$$ select w.id from public.answers w join public.attempts a on a.id = w.attempt_id where a.access_code = p_code $$;

-- 자주 쓰는 문장
create function pg_temp.rev(p_code text, p_followup boolean default false) returns text language sql as
$$ select format('insert into public.answer_revisions (answer_id, is_followup, body) values (%s, %L, %L)',
                 pg_temp.ans(p_code), p_followup, '검사 답안') $$;
create function pg_temp.turn(p_code text, p_outcome text default 'answered') returns text language sql as
$$ select format('insert into public.ai_turns (answer_id, question, outcome, reply) values (%s, %L, %L, %L)',
                 pg_temp.ans(p_code), '검사 질문', p_outcome, case when p_outcome = 'failed' then null else '검사 답변' end) $$;

-- ============================================================
-- 검사용 줄 (팀이 SQL로 넣는 것과 같은 길: postgres)
-- ============================================================
-- 교수 P1(시험 E1 작성 중, E2 응시 중), 교수 P2(시험 E3). E2의 소문항은 B 묶음, AI 질문 2회, 시험 60분.

insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.professors (id, name) values
  ('11111111-1111-1111-1111-111111111111', '검사 교수 1'),
  ('22222222-2222-2222-2222-222222222222', '검사 교수 2');

insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-E1', 60, 'v1'),
  ('11111111-1111-1111-1111-111111111111', 'T-E2', 60, 'v1'),
  ('22222222-2222-2222-2222-222222222222', 'T-E3', 60, 'v1');

insert into public.questions (exam_id, position, passage)
select id, 1, '검사 제시문' from public.exams where title in ('T-E1', 'T-E2');
insert into public.subquestions (question_id, position, prompt, bundle, ai_question_limit)
select q.id, 1, '검사 소문항', 'B', 2
from public.questions q join public.exams e on e.id = q.exam_id where e.title in ('T-E1', 'T-E2');

-- E2를 응시 중으로 (서버와 같은 길: 상태 함수)
select pg_temp.check_value('준비: E2 draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E2'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_value('준비: E2 checking→ready', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E2'), 'checking', 'ready', 'professor'), 'true');
select pg_temp.check_value('준비: E2 ready→open', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E2'), 'ready', 'open', 'professor'), 'true');

-- E2의 응시들. 시작 시각을 과거로 둔 응시는 마감 검사용이다 (상태 함수는 시작 시각을 지금으로만 적으므로 직접 넣는다).
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at, followup_started_at)
select pg_temp.exam('T-E2'), v.code, v.code, v.lang::public.exam_language, v.status::public.attempt_status,
       now() - v.started_ago::interval, now() - v.followup_ago::interval
from (values
  -- 코드            언어   상태           시작 전           확인 질문 시작 전
  ('T-ISSUED-01',  null,  'issued',      null,              null),
  ('T-INPROG-01',  null,  'issued',      null,              null),
  ('T-GRACE-001',  'ko',  'in_progress', '60 min 5 sec',    null),  -- 마감 5초 지남: 여유 안
  ('T-LATE-0001',  'ko',  'in_progress', '60 min 20 sec',   null),  -- 마감 20초 지남: 여유 밖
  ('T-EXT-00001',  'ko',  'in_progress', '60 min 50 sec',   null),  -- 연장 60초로 마감 전
  ('T-NOEXT-001',  'ko',  'in_progress', '60 min 50 sec',   null),  -- 연장 없음: 여유 밖
  ('T-EXTFIX-01',  'ko',  'in_progress', '60 min 50 sec',   null),  -- 연장 +60 뒤 -60으로 바로잡음
  ('T-FU-OK-001',  'ko',  'followup',    '50 min',          '1 min'),
  ('T-FU-GRACE1',  'ko',  'followup',    '50 min',          '10 min 5 sec'),
  ('T-FU-LATE-1',  'en',  'followup',    '50 min',          '10 min 20 sec'), -- 연장 120초가 있어도 확인 질문에는 안 붙음
  ('T-FU-NONE-1',  'ko',  'followup',    '50 min',          null)   -- 확인 질문이 아직 준비 안 됨
) as v (code, lang, status, started_ago, followup_ago);

insert into public.answers (attempt_id, subquestion_id)
select a.id, pg_temp.sub('T-E2') from public.attempts a where a.exam_id = pg_temp.exam('T-E2');

insert into public.time_extensions (attempt_id, seconds, reason) values
  (pg_temp.att('T-EXT-00001'), 60, '검사: AI 장애'),
  (pg_temp.att('T-EXTFIX-01'), 60, '검사: 잘못 넣음'),
  (pg_temp.att('T-EXTFIX-01'), -60, '검사: 바로잡음'),
  (pg_temp.att('T-FU-LATE-1'), 120, '검사: 응시 시간 연장');

-- 교수 2의 시험 E3에도 하위 줄(응시·답안 줄·문장)을 둔다. 교수 1이 교수 2의 줄을 못 보는 쪽과,
-- "모두에게 숨기는" 잘못된 정책(자기 것도 0건)을 함께 잡으려고.
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-E3'), 1, '검사 제시문 2');
insert into public.subquestions (question_id, position, prompt, bundle, ai_question_limit)
select q.id, 1, '검사 소문항 2', 'B', 2 from public.questions q where q.exam_id = pg_temp.exam('T-E3');
insert into public.rubric_items (subquestion_id, position, name, description, points) values (pg_temp.sub('T-E3'), 1, '검사 기준', '', 5); -- ⑪ 교수 읽기 가림용 (열기 전에 넣는다)
select pg_temp.check_value('준비: E3 draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E3'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_value('준비: E3 checking→ready', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E3'), 'checking', 'ready', 'professor'), 'true');
select pg_temp.check_value('준비: E3 ready→open', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E3'), 'ready', 'open', 'professor'), 'true');
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at)
values (pg_temp.exam('T-E3'), 'T-P2-SUB-01', 'T-P2-SUB-01', 'ko', 'in_progress', now() - interval '10 min');
insert into public.answers (attempt_id, subquestion_id) values (pg_temp.att('T-P2-SUB-01'), pg_temp.sub('T-E3'));
select pg_temp.check_ok('준비: E3 답안 줄', pg_temp.rev('T-P2-SUB-01'));
select pg_temp.check_value('준비: E3 제출', format('select public.change_attempt_status(%s, %L, %L, %L)', pg_temp.att('T-P2-SUB-01'), 'in_progress', 'followup', 'student'), 'true');
select pg_temp.check_ok('준비: E3 답안 문장',
  format('insert into public.sentences (answer_id, position, body) values (%s, 1, %L)', pg_temp.ans('T-P2-SUB-01'), '교수 2 시험의 문장'));

-- ============================================================
-- ① 단계에 안 맞는 줄: 발급 상태에서 답안 저장·AI 대화
-- ============================================================
select pg_temp.check_error('1a 발급 상태 답안 저장', pg_temp.rev('T-ISSUED-01'), 'wrong stage');
select pg_temp.check_error('1b 발급 상태 AI 대화', pg_temp.turn('T-ISSUED-01'), 'wrong stage');
select pg_temp.check_error('1c 확인 질문 중 답안 저장', pg_temp.rev('T-FU-OK-001'), 'wrong stage');
select pg_temp.check_error('1d 확인 질문 중 AI 대화', pg_temp.turn('T-FU-OK-001'), 'wrong stage');

-- ============================================================
-- ② 시험 내용 잠금
-- ============================================================
select pg_temp.check_error('2a 응시 중 시험의 소문항 고치기',
  format('update public.subquestions set prompt = %L where id = %s', '바꾼 문구', pg_temp.sub('T-E2')), 'exam content is locked');
select pg_temp.check_error('2b 응시 중 시험에 문항 더하기',
  format('insert into public.questions (exam_id, position, passage) values (%s, 2, %L)', pg_temp.exam('T-E2'), '새 제시문'), 'exam content is locked');
select pg_temp.check_ok('2c 작성 중 시험의 소문항 고치기',
  format('update public.subquestions set prompt = %L where id = %s', '바꾼 문구', pg_temp.sub('T-E1')));

-- ============================================================
-- ③ 시험 상태: 앞으로만 (점검 중 → 작성 중만 예외), 지우기 불가
-- ============================================================
select pg_temp.check_error('3a 시험 상태 되돌리기 (open→ready)',
  format('update public.exams set status = %L where id = %s', 'ready', pg_temp.exam('T-E2')), 'status cannot go back');
select pg_temp.check_value('3b E1 draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E1'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_value('3c 같은 요청 두 번째는 false', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E1'), 'draft', 'checking', 'professor'), 'false');
select pg_temp.check_value('3d 점검 중 → 작성 중은 허용', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E1'), 'checking', 'draft', 'professor'), 'true');
select pg_temp.check_error('3e 시험 지우기', format('delete from public.exams where id = %s', pg_temp.exam('T-E1')), 'DELETE is not allowed');
select pg_temp.check_error('3f 상태 변화 기록의 actor는 세 값만',
  format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E1'), 'draft', 'checking', 'admin'), 'state_changes_actor_check');

-- ============================================================
-- ④ 응시 상태 함수: 같은 요청 두 번이면 두 번째는 false, 응시 중으로 갈 때 시작 시각
-- ============================================================
select pg_temp.check_ok('4a 입장: 언어 고르기', format('update public.attempts set language = %L where id = %s', 'ko', pg_temp.att('T-INPROG-01')));
select pg_temp.check_value('4b issued→entered', format('select public.change_attempt_status(%s, %L, %L, %L)', pg_temp.att('T-INPROG-01'), 'issued', 'entered', 'student'), 'true');
select pg_temp.check_value('4c 같은 요청 두 번째는 false', format('select public.change_attempt_status(%s, %L, %L, %L)', pg_temp.att('T-INPROG-01'), 'issued', 'entered', 'student'), 'false');
select pg_temp.check_value('4d entered→in_progress', format('select public.change_attempt_status(%s, %L, %L, %L)', pg_temp.att('T-INPROG-01'), 'entered', 'in_progress', 'student'), 'true');
select pg_temp.check_value('4e 시작 시각이 DB 시각으로 적힘', format('select started_at is not null from public.attempts where id = %s', pg_temp.att('T-INPROG-01')), 'true');
select pg_temp.check_value('4f 상태 변화 기록 2줄', format('select count(*) from public.state_changes where attempt_id = %s', pg_temp.att('T-INPROG-01')), '2');

-- ============================================================
-- ⑤ 응시 중: 답안 줄은 받고, 확인 답변 줄은 거부
-- ============================================================
select pg_temp.check_ok('5a 응시 중 답안 저장', pg_temp.rev('T-INPROG-01'));
select pg_temp.check_error('5b 응시 중 확인 답변 저장', pg_temp.rev('T-INPROG-01', true), 'wrong stage');

-- ============================================================
-- ⑥ 시험 AI 질문 횟수 (이 소문항은 2회): answered만 센다
-- ============================================================
select pg_temp.check_ok('6a 질문 1회', pg_temp.turn('T-INPROG-01'));
select pg_temp.check_ok('6b 질문 2회', pg_temp.turn('T-INPROG-01'));
select pg_temp.check_error('6c 질문 3회 (횟수 넘김)', pg_temp.turn('T-INPROG-01'), 'ai question limit reached');
select pg_temp.check_ok('6d 거절(refused)은 횟수와 상관없이 받음', pg_temp.turn('T-INPROG-01', 'refused'));
select pg_temp.check_ok('6e 장애(failed)도 받음', pg_temp.turn('T-INPROG-01', 'failed'));

-- ============================================================
-- ⑦ 쌓기만 하는 표
-- ============================================================
select pg_temp.check_error('7a 답안 줄 고치기', format('update public.answer_revisions set body = %L where answer_id = %s', '고친 답', pg_temp.ans('T-INPROG-01')), 'append-only');
select pg_temp.check_error('7b AI 대화 지우기', format('delete from public.ai_turns where answer_id = %s', pg_temp.ans('T-INPROG-01')), 'append-only');

-- ============================================================
-- ⑧ 문장 나누기: 제출 전 거부, 제출 뒤 받음 (확인 답변 문장은 확인 질문이 끝난 뒤)
-- ============================================================
select pg_temp.check_error('8a 제출 전 답안 문장',
  format('insert into public.sentences (answer_id, position, body) values (%s, 1, %L)', pg_temp.ans('T-INPROG-01'), '문장'), 'wrong stage');
select pg_temp.check_ok('8b 제출 뒤 답안 문장',
  format('insert into public.sentences (answer_id, position, body) values (%s, 1, %L)', pg_temp.ans('T-FU-OK-001'), '문장'));
select pg_temp.check_error('8c 확인 질문 중 확인 답변 문장',
  format('insert into public.sentences (answer_id, is_followup, position, body) values (%s, true, 1, %L)', pg_temp.ans('T-FU-OK-001'), '문장'), 'wrong stage');

-- ============================================================
-- ⑨ 응시 줄: 상태 되돌리기·언어 바꾸기 거부
-- ============================================================
select pg_temp.check_error('9a 응시 상태 되돌리기',
  format('update public.attempts set status = %L where id = %s', 'in_progress', pg_temp.att('T-FU-OK-001')), 'status cannot go back');
select pg_temp.check_error('9b 응시 언어 바꾸기',
  format('update public.attempts set language = %L where id = %s', 'en', pg_temp.att('T-FU-OK-001')), 'fixed once written');
select pg_temp.check_error('9c 시작 시각 다시 적기',
  format('update public.attempts set started_at = now() where id = %s', pg_temp.att('T-FU-OK-001')), 'fixed once written');

-- ============================================================
-- ⑩ 문장: "사람의 몫" 표시는 한 번 채우면 고정, 지우기 불가
-- ============================================================
select pg_temp.check_ok('10a 사람의 몫 표시 채우기',
  format('update public.sentences set is_human_part = true where answer_id = %s', pg_temp.ans('T-FU-OK-001')));
select pg_temp.check_error('10b 사람의 몫 표시 바꾸기',
  format('update public.sentences set is_human_part = false where answer_id = %s', pg_temp.ans('T-FU-OK-001')), 'fill-once');
select pg_temp.check_error('10c 문장 지우기',
  format('delete from public.sentences where answer_id = %s', pg_temp.ans('T-FU-OK-001')), 'fill-once');

-- ============================================================
-- ⑪ 교수 읽기 가림 (RLS)
-- ============================================================
select pg_temp.check_value('11a 교수 1은 자기 시험 2개', 'select count(*) from public.exams', '2', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('11b 교수 2는 자기 시험 1개', 'select count(*) from public.exams', '1', 'authenticated', '22222222-2222-2222-2222-222222222222');
select pg_temp.check_value('11c 교수 1은 자기 시험의 응시 전부', 'select count(*) from public.attempts',
  (select count(*)::text from public.attempts a join public.exams e on e.id = a.exam_id
    where e.professor_id = '11111111-1111-1111-1111-111111111111'), 'authenticated', '11111111-1111-1111-1111-111111111111');
-- 기대값은 "그 교수 시험의 줄 수"다. 0이면 모두 숨기는 정책도 통과하므로, 먼저 양쪽 다 줄이 있는지 본다.
select pg_temp.check_value('11d0 검사 데이터: 교수 1·2 시험 모두 응시·답안 줄·문장이 있다',
  $q$select bool_and(n > 0) from (
       select count(*) as n from public.attempts a join public.exams e on e.id = a.exam_id group by e.professor_id
       union all
       select count(*) from public.answer_revisions r join public.answers w on w.id = r.answer_id
         join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id group by e.professor_id
       union all
       select count(*) from public.sentences s join public.answers w on w.id = s.answer_id
         join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id group by e.professor_id) as t
     having count(*) = 6$q$, 'true');
select pg_temp.check_value('11d 교수 2는 자기 시험의 응시만', 'select count(*) from public.attempts',
  (select count(*)::text from public.attempts a join public.exams e on e.id = a.exam_id
    where e.professor_id = '22222222-2222-2222-2222-222222222222'), 'authenticated', '22222222-2222-2222-2222-222222222222');
select pg_temp.check_value('11e1 교수 1은 자기 시험의 답안 줄만, 전부', 'select count(*) from public.answer_revisions',
  (select count(*)::text from public.answer_revisions r join public.answers w on w.id = r.answer_id
    join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id
    where e.professor_id = '11111111-1111-1111-1111-111111111111'), 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('11e2 교수 2는 자기 시험의 답안 줄만, 전부', 'select count(*) from public.answer_revisions',
  (select count(*)::text from public.answer_revisions r join public.answers w on w.id = r.answer_id
    join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id
    where e.professor_id = '22222222-2222-2222-2222-222222222222'), 'authenticated', '22222222-2222-2222-2222-222222222222');
select pg_temp.check_value('11f1 교수 1은 자기 시험의 문장만, 전부', 'select count(*) from public.sentences',
  (select count(*)::text from public.sentences s join public.answers w on w.id = s.answer_id
    join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id
    where e.professor_id = '11111111-1111-1111-1111-111111111111'), 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('11f2 교수 2는 자기 시험의 문장만, 전부', 'select count(*) from public.sentences',
  (select count(*)::text from public.sentences s join public.answers w on w.id = s.answer_id
    join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id
    where e.professor_id = '22222222-2222-2222-2222-222222222222'), 'authenticated', '22222222-2222-2222-2222-222222222222');
-- 교수 화면 코드가 교수 로그인 정보로 읽는 나머지 표 (C-1·C-5). answers는 점수 쓰기 전 "이 교수의 답안인가" 확인에도 쓰인다
-- (확인을 통과하면 서버 열쇠로 scores를 넣으므로, answers 가림이 틀리면 다른 교수의 답안에 점수가 써진다).
-- 검사 줄: 양쪽 교수 시험에 채점 기준·점수·채점 기록을 하나씩 둔다 (서버 열쇠로).
insert into public.rubric_items (subquestion_id, position, name, description, points) values (pg_temp.sub('T-E1'), 1, '검사 기준', '', 5); -- E3 것은 열기 전에 넣었다
insert into public.scores (answer_id, points) values (pg_temp.ans('T-FU-OK-001'), 3), (pg_temp.ans('T-P2-SUB-01'), 4);
insert into public.work_sessions (attempt_id, stage) values (pg_temp.att('T-FU-OK-001'), 'grading'), (pg_temp.att('T-P2-SUB-01'), 'grading');

-- 표 하나: 교수 1·2가 각자 자기 시험의 줄만, 빠짐없이 본다. 개수가 아니라 줄 번호 모음으로 비교한다
-- (개수만 보면 "자기 줄은 숨기고 남의 줄을 보여 주는" 정책도 양쪽 1건씩이면 통과한다).
-- p_owner는 그 표의 줄마다 (줄 번호, 주인 교수 id)를 내는 select다.
create function pg_temp.check_own(p_label text, p_table text, p_owner text) returns void language plpgsql as $$
declare
  v_p1 text := '11111111-1111-1111-1111-111111111111';
  v_p2 text := '22222222-2222-2222-2222-222222222222';
  v_ids1 text;
  v_ids2 text;
begin
  execute format(
    'select coalesce(array_agg(id order by id) filter (where o = %L), ''{}'')::text, coalesce(array_agg(id order by id) filter (where o = %L), ''{}'')::text from (%s) as t(id, o)',
    v_p1, v_p2, p_owner) into v_ids1, v_ids2;
  -- 비어 있으면 모두 숨기는 정책도 통과하므로 양쪽 다 줄이 있어야 한다
  perform pg_temp.check_value(p_label || '0 검사 데이터: 교수 1·2 모두 줄이 있다', format('select %L <> ''{}'' and %L <> ''{}''', v_ids1, v_ids2), 'true');
  perform pg_temp.check_value(p_label || '1 교수 1은 자기 시험의 줄만, 전부',
    format('select coalesce(array_agg(id order by id), ''{}'')::text from public.%I', p_table), v_ids1, 'authenticated', v_p1);
  perform pg_temp.check_value(p_label || '2 교수 2는 자기 시험의 줄만, 전부',
    format('select coalesce(array_agg(id order by id), ''{}'')::text from public.%I', p_table), v_ids2, 'authenticated', v_p2);
end;
$$;
select pg_temp.check_own('11j professors', 'professors', 'select id, id::text from public.professors where id in (''11111111-1111-1111-1111-111111111111'', ''22222222-2222-2222-2222-222222222222'')');
select pg_temp.check_own('11k questions', 'questions', 'select q.id, e.professor_id::text from public.questions q join public.exams e on e.id = q.exam_id');
select pg_temp.check_own('11l subquestions', 'subquestions',
  'select s.id, e.professor_id::text from public.subquestions s join public.questions q on q.id = s.question_id join public.exams e on e.id = q.exam_id');
select pg_temp.check_own('11m rubric_items', 'rubric_items',
  'select r.id, e.professor_id::text from public.rubric_items r join public.subquestions s on s.id = r.subquestion_id join public.questions q on q.id = s.question_id join public.exams e on e.id = q.exam_id');
select pg_temp.check_own('11n answers', 'answers',
  'select w.id, e.professor_id::text from public.answers w join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id');
select pg_temp.check_own('11o scores', 'scores',
  'select c.id, e.professor_id::text from public.scores c join public.answers w on w.id = c.answer_id join public.attempts a on a.id = w.attempt_id join public.exams e on e.id = a.exam_id');
select pg_temp.check_own('11p work_sessions', 'work_sessions',
  'select ws.id, e.professor_id::text from public.work_sessions ws left join public.attempts a on a.id = ws.attempt_id join public.exams e on e.id = coalesce(ws.exam_id, a.exam_id)');
-- 점수 넣기 전 확인(write.ts findAnswer)과 같은 읽기: 교수 2는 교수 1의 답안 칸을 번호로 찾아도 못 본다 → not_found
select pg_temp.check_value('11q 교수 2가 교수 1의 답안 칸을 번호로 찾기',
  format('select count(*) from public.answers where id = %s', pg_temp.ans('T-FU-OK-001')), '0', 'authenticated', '22222222-2222-2222-2222-222222222222');
select pg_temp.check_value('11r 교수 2가 교수 1의 채점 기록을 번호로 찾기',
  format('select count(*) from public.work_sessions where attempt_id = %s', pg_temp.att('T-FU-OK-001')), '0', 'authenticated', '22222222-2222-2222-2222-222222222222');
select pg_temp.check_value('11g 로그인 id 없으면 시험 0건', 'select count(*) from public.exams', '0', 'authenticated', null);
select pg_temp.check_error('11h 교수가 실명 대응표 읽기', 'select count(*) from public.attempt_identities', 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_error('11i 교수가 AI 호출 로그 읽기', 'select count(*) from public.ai_calls', 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');

-- ============================================================
-- ⑫ 교수·익명은 쓰지 못함, 상태 함수 실행 못 함, 익명은 읽지도 못함
-- ============================================================
select pg_temp.check_error('12a 교수가 시험 직접 만들기',
  format('insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values (%L, %L, 60, %L)',
         '11111111-1111-1111-1111-111111111111', '몰래', 'v1'), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_error('12b 교수가 점수 직접 넣기',
  format('insert into public.scores (answer_id, points) values (%s, 10)', pg_temp.ans('T-FU-OK-001')), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_error('12c 교수가 시험 상태 함수 실행',
  format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-E1'), 'draft', 'checking', 'professor'), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_error('12d 교수가 응시 상태 함수 실행',
  format('select public.change_attempt_status(%s, %L, %L, %L)', pg_temp.att('T-FU-OK-001'), 'followup', 'completed', 'professor'), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_error('12e 익명이 시험 읽기', 'select count(*) from public.exams', 'permission denied', 'anon');
select pg_temp.check_error('12f 익명이 규칙표 읽기', 'select count(*) from public.rulebooks', 'permission denied', 'anon');
select pg_temp.check_error('12g 익명이 답안 저장', pg_temp.rev('T-INPROG-01'), 'permission denied', 'anon');
select pg_temp.check_error('12h 서버 열쇠도 TRUNCATE는 못 함', 'truncate public.highlights', 'permission denied');

-- ============================================================
-- ⑬ 마감 (새 규칙): 시작 + 시험 시간 + 연장 합 + 여유 15초를 넘긴 답안 줄·AI 대화 줄 거부
-- ============================================================
select pg_temp.check_ok('13a 마감 5초 뒤 답안 저장 (여유 안)', pg_temp.rev('T-GRACE-001'));
select pg_temp.check_ok('13b 마감 5초 뒤 AI 대화 (여유 안)', pg_temp.turn('T-GRACE-001'));
select pg_temp.check_error('13c 마감 20초 뒤 답안 저장', pg_temp.rev('T-LATE-0001'), 'past deadline');
select pg_temp.check_error('13d 마감 20초 뒤 AI 대화', pg_temp.turn('T-LATE-0001'), 'past deadline');
select pg_temp.check_error('13e 마감 20초 뒤 거절 대화도', pg_temp.turn('T-LATE-0001', 'refused'), 'past deadline');
select pg_temp.check_ok('13f 연장 60초가 있으면 받음', pg_temp.rev('T-EXT-00001'));
select pg_temp.check_ok('13g 연장 60초가 있으면 AI 대화도 받음', pg_temp.turn('T-EXT-00001'));
select pg_temp.check_error('13h 같은 시각, 연장 없으면 거부', pg_temp.rev('T-NOEXT-001'), 'past deadline');
select pg_temp.check_error('13i 연장을 음수 줄로 바로잡으면 거부', pg_temp.rev('T-EXTFIX-01'), 'past deadline');
select pg_temp.check_ok('13j 방금 시작한 응시는 받음', pg_temp.rev('T-INPROG-01'));

-- ============================================================
-- ⑭ 확인 답변 마감 (새 규칙): 확인 질문 시작 + 10분 + 여유 15초, 시간 연장은 붙지 않음
-- ============================================================
select pg_temp.check_ok('14a 확인 질문 1분째 확인 답변', pg_temp.rev('T-FU-OK-001', true));
select pg_temp.check_ok('14b 10분 5초째 확인 답변 (여유 안)', pg_temp.rev('T-FU-GRACE1', true));
select pg_temp.check_error('14c 10분 20초째 확인 답변 (응시 시간 연장 120초가 있어도)', pg_temp.rev('T-FU-LATE-1', true), 'past deadline');
select pg_temp.check_error('14d 확인 질문 시작 전 확인 답변', pg_temp.rev('T-FU-NONE-1', true), 'timer not started');

-- ============================================================
-- ⑮ AI 호출 기록 (새 규칙): 테스트·3단 비교만 시험 없이
-- ============================================================
select pg_temp.check_ok('15a 테스트 호출은 시험 없이',
  $q$insert into public.ai_calls (purpose, model, prompt_version, latency_ms, ok) values ('test', 'claude', 'exam-ai-v1', 1200, true)$q$);
select pg_temp.check_ok('15b 3단 비교 호출은 시험 없이',
  $q$insert into public.ai_calls (purpose, model, prompt_version, latency_ms, ok) values ('compare', 'claude', 'one-line', 900, true)$q$);
select pg_temp.check_error('15c 시험 AI 호출은 시험 번호가 꼭 있음',
  $q$insert into public.ai_calls (purpose, model, prompt_version, latency_ms, ok) values ('exam_ai', 'claude', 'exam-ai-v1', 1200, true)$q$, 'ai_calls_exam_required_check');
select pg_temp.check_error('15d 시험 없이 응시만 적기',
  format($q$insert into public.ai_calls (attempt_id, purpose, model, prompt_version, latency_ms, ok) values (%s, 'test', 'claude', 'exam-ai-v1', 1200, true)$q$, pg_temp.att('T-INPROG-01')), 'ai_calls_exam_required_check');
select pg_temp.check_error('15e 없는 용도',
  format($q$insert into public.ai_calls (exam_id, purpose, model, prompt_version, latency_ms, ok) values (%s, 'other', 'claude', 'v1', 1, true)$q$, pg_temp.exam('T-E2')), 'ai_calls_purpose_check');
select pg_temp.check_ok('15f 시험 AI 호출 (시험·응시 있음)',
  format($q$insert into public.ai_calls (exam_id, attempt_id, purpose, model, prompt_version, latency_ms, ok) values (%s, %s, 'exam_ai', 'claude', 'exam-ai-v1', 1200, true)$q$,
         pg_temp.exam('T-E2'), pg_temp.att('T-INPROG-01')));

-- ============================================================
-- ⑯ 누수 점검 기록 (새 규칙): 시험 AI 지시문 버전 필수
-- ============================================================
select pg_temp.check_error('16a 지시문 버전 없이 점검 기록',
  format($q$insert into public.leak_check_runs (subquestion_id, run_no, bundle, prompt_snapshot) values (%s, 1, 'B', '검사 소문항')$q$, pg_temp.sub('T-E2')), 'prompt_version');
select pg_temp.check_ok('16b 지시문 버전과 함께 점검 기록',
  format($q$insert into public.leak_check_runs (subquestion_id, run_no, bundle, prompt_snapshot, prompt_version) values (%s, 1, 'B', '검사 소문항', 'exam-ai-v1')$q$, pg_temp.sub('T-E2')));

-- ============================================================
-- ⑰ 교수 작업 시간 (새 규칙): 처음 한 번 드는 시간
-- ============================================================
select pg_temp.check_ok('17a 처음 한 번 드는 시간 (시험에 붙음)',
  format($q$insert into public.work_sessions (exam_id, stage) values (%s, 'setup_once')$q$, pg_temp.exam('T-E1')));
select pg_temp.check_error('17b 처음 한 번 드는 시간을 응시에 붙이기',
  format($q$insert into public.work_sessions (attempt_id, stage) values (%s, 'setup_once')$q$, pg_temp.att('T-INPROG-01')), 'violates check constraint');
select pg_temp.check_error('17c 없는 단계',
  format($q$insert into public.work_sessions (exam_id, stage) values (%s, 'other')$q$, pg_temp.exam('T-E1')), 'work_sessions_stage_check');

-- ============================================================
-- ⑱ 확인 질문의 인용: 같은 답안 칸의 문장만 (다른 학생의 문장이 학생 화면에 나가지 않게)
-- ============================================================
select pg_temp.check_ok('18a 준비: 다른 학생(T-FU-GRACE1)의 답안 문장',
  format('insert into public.sentences (answer_id, position, body) values (%s, 1, %L)', pg_temp.ans('T-FU-GRACE1'), '다른 학생 문장'));
select pg_temp.check_error('18b 다른 답안 칸의 문장을 인용',
  format($q$insert into public.followup_questions (answer_id, kind, body, sentence_id)
            select %s, 'reason', '검사 질문', s.id from public.sentences s where s.answer_id = %s and not s.is_followup$q$,
         pg_temp.ans('T-FU-OK-001'), pg_temp.ans('T-FU-GRACE1')), 'foreign key');
select pg_temp.check_ok('18c 같은 답안 칸의 문장을 인용',
  format($q$insert into public.followup_questions (answer_id, kind, body, sentence_id)
            select %s, 'reason', '검사 질문', s.id from public.sentences s where s.answer_id = %s and not s.is_followup$q$,
         pg_temp.ans('T-FU-OK-001'), pg_temp.ans('T-FU-OK-001')));
select pg_temp.check_value('18d 인용한 질문이 실제로 한 줄 들어감',
  format('select count(*) from public.followup_questions where answer_id = %s', pg_temp.ans('T-FU-OK-001')), '1');

-- ============================================================
-- ⑲ 실명 대응표: 적힌 학번·이름은 못 바꾸고, 지울 수 없다
-- ============================================================
select pg_temp.check_ok('19a 실명 대응표 넣기 (서버)',
  format($q$insert into public.attempt_identities (attempt_id, student_no, name) values (%s, '20260001', '검사 학생')$q$, pg_temp.att('T-FU-OK-001')));
select pg_temp.check_error('19b 학번 바꾸기',
  format($q$update public.attempt_identities set student_no = '20269999' where attempt_id = %s$q$, pg_temp.att('T-FU-OK-001')), 'already written');
select pg_temp.check_error('19c 이름 바꾸기',
  format($q$update public.attempt_identities set name = '다른 학생' where attempt_id = %s$q$, pg_temp.att('T-FU-OK-001')), 'already written');
select pg_temp.check_error('19d 실명 대응표 지우기',
  format('delete from public.attempt_identities where attempt_id = %s', pg_temp.att('T-FU-OK-001')), 'DELETE on public.attempt_identities is not allowed');
select pg_temp.check_error('19e 같은 응시에 두 번째 대응표',
  format($q$insert into public.attempt_identities (attempt_id, student_no) values (%s, '20260002')$q$, pg_temp.att('T-FU-OK-001')), 'duplicate key');

-- ============================================================
-- 끝
-- ============================================================
do $$
begin
  raise notice 'ALL PASSED (%)', (select count(*) from results);
end;
$$;
