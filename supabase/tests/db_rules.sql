-- DB 규칙 검사: "DB가 직접 막는 것"이 실제로 막히는지, 막지 말아야 할 것은 받는지 한 번에 확인한다.
-- 기준: 01_기획/데이터구조.md "DB가 직접 막는 것"·"권한"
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
  ('T-FU-LATE-1',  'en',  'in_progress', '50 min',          '10 min 20 sec'), -- 연장 120초가 있어도 확인 질문에는 안 붙음 (연장을 넣은 뒤 제출)
  ('T-FU-NONE-1',  'ko',  'followup',    '50 min',          null)   -- 확인 질문이 아직 준비 안 됨
) as v (code, lang, status, started_ago, followup_ago);

insert into public.answers (attempt_id, subquestion_id)
select a.id, pg_temp.sub('T-E2') from public.attempts a where a.exam_id = pg_temp.exam('T-E2');

insert into public.time_extensions (attempt_id, seconds, reason) values
  (pg_temp.att('T-EXT-00001'), 60, '검사: AI 장애'),
  (pg_temp.att('T-EXTFIX-01'), 60, '검사: 잘못 넣음'),
  (pg_temp.att('T-EXTFIX-01'), -60, '검사: 바로잡음'),
  (pg_temp.att('T-FU-LATE-1'), 120, '검사: 응시 시간 연장');
select pg_temp.check_value('준비: T-FU-LATE-1 제출', format('select public.change_attempt_status(%s, %L, %L, %L)', pg_temp.att('T-FU-LATE-1'), 'in_progress', 'followup', 'student'), 'true');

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
-- ③ 시험 상태: 앞으로, 또는 바로 앞 단계로 한 칸 (되돌리기는 ㉛), 지우기 불가
-- ============================================================
select pg_temp.check_error('3a 응시 줄이 있는 시험은 준비 완료로 못 되돌림 (open→ready)',
  format('update public.exams set status = %L where id = %s', 'ready', pg_temp.exam('T-E2')), 'exam has attempts');
select pg_temp.check_error('3g 두 칸 되돌리기 (open→checking)',
  format('update public.exams set status = %L where id = %s', 'checking', pg_temp.exam('T-E2')), 'one step only');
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
-- 교수 화면 코드가 교수 로그인 정보로 읽는 나머지 표. answers는 점수 쓰기 전 "이 교수의 답안인가" 확인에도 쓰인다
-- (확인을 통과하면 서버 열쇠로 scores를 넣으므로, answers 가림이 틀리면 다른 교수의 답안에 점수가 써진다).
-- 검사 줄: 양쪽 교수 시험에 채점 기준·점수·채점 기록을 하나씩 둔다 (서버 열쇠로).
insert into public.rubric_items (subquestion_id, position, name, description, points) values (pg_temp.sub('T-E1'), 1, '검사 기준', '', 5); -- E3 것은 열기 전에 넣었다
-- 점수는 채점 중·완료일 때만 받는다(scores_stage, ㉑에서 검사). 여기 줄은 읽기 가림만 보려는 것이라 그 검사를 잠깐 끄고 넣는다.
alter table public.scores disable trigger scores_stage;
insert into public.scores (answer_id, points) values (pg_temp.ans('T-FU-OK-001'), 3), (pg_temp.ans('T-P2-SUB-01'), 4);
alter table public.scores enable trigger scores_stage;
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
-- 점수 넣기 전 확인(write/grading.ts findAnswer)과 같은 읽기: 교수 2는 교수 1의 답안 칸을 번호로 찾아도 못 본다 → not_found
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
-- ⑮ AI 호출 기록 (새 규칙): test·compare만 시험 없이
-- ============================================================
select pg_temp.check_ok('15a 테스트 호출은 시험 없이',
  $q$insert into public.ai_calls (purpose, model, prompt_version, latency_ms, ok) values ('test', 'claude', 'exam-ai-v1', 1200, true)$q$);
select pg_temp.check_ok('15b 비교(compare) 호출은 시험 없이',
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
select pg_temp.check_ok('15g 강의자료 변환 호출',
  format($q$insert into public.ai_calls (exam_id, purpose, model, prompt_version, latency_ms, ok) values (%s, 'material_convert', 'claude', 'transcribe-v1', 9000, true)$q$, pg_temp.exam('T-E2')));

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
-- 질문을 받는 응시는 T-FU-NONE-1 (확인 질문 중, 10분 시작 전). 10분이 시작된 응시에는 질문이 더 들어오지 않는다(18e).
select pg_temp.check_ok('18a 준비: 다른 학생(T-FU-GRACE1)의 답안 문장',
  format('insert into public.sentences (answer_id, position, body) values (%s, 1, %L)', pg_temp.ans('T-FU-GRACE1'), '다른 학생 문장'));
select pg_temp.check_ok('18a2 준비: 질문받을 학생(T-FU-NONE-1)의 답안 문장',
  format('insert into public.sentences (answer_id, position, body) values (%s, 1, %L)', pg_temp.ans('T-FU-NONE-1'), '내 문장'));
select pg_temp.check_error('18b 다른 답안 칸의 문장을 인용',
  format($q$insert into public.followup_questions (answer_id, kind, body, sentence_id)
            select %s, 'reason', '검사 질문', s.id from public.sentences s where s.answer_id = %s and not s.is_followup$q$,
         pg_temp.ans('T-FU-NONE-1'), pg_temp.ans('T-FU-GRACE1')), 'foreign key');
select pg_temp.check_ok('18c 같은 답안 칸의 문장을 인용',
  format($q$insert into public.followup_questions (answer_id, kind, body, sentence_id)
            select %s, 'reason', '검사 질문', s.id from public.sentences s where s.answer_id = %s and not s.is_followup$q$,
         pg_temp.ans('T-FU-NONE-1'), pg_temp.ans('T-FU-NONE-1')));
select pg_temp.check_value('18d 인용한 질문이 실제로 한 줄 들어감',
  format('select count(*) from public.followup_questions where answer_id = %s', pg_temp.ans('T-FU-NONE-1')), '1');
select pg_temp.check_error('18e 10분이 시작된 응시에 확인 질문 넣기',
  format($q$insert into public.followup_questions (answer_id, kind, body, sentence_id)
            select %s, 'reason', '검사 질문', s.id from public.sentences s where s.answer_id = %s and not s.is_followup$q$,
         pg_temp.ans('T-FU-OK-001'), pg_temp.ans('T-FU-OK-001')), 'followup question is not allowed');
select pg_temp.check_error('18f 응시 중인 응시에 확인 질문 넣기 (단계 검사가 먼저 막음)',
  format($q$insert into public.followup_questions (answer_id, kind, body) values (%s, 'reason', '검사 질문')$q$, pg_temp.ans('T-GRACE-001')),
  'followup question is not allowed');

-- ============================================================
-- ⑲ 실명 대응표: 적힌 학번·이름은 못 바꾸고, 지울 수 없다
-- ============================================================
select pg_temp.check_ok('19a 실명 대응표 넣기 (서버)',
  format($q$insert into public.attempt_identities (attempt_id, exam_id, student_no, name) values (%s, %s, '20260001', '검사 학생')$q$, pg_temp.att('T-FU-OK-001'), pg_temp.exam('T-E2')));
select pg_temp.check_error('19b 학번 바꾸기',
  format($q$update public.attempt_identities set student_no = '20269999' where attempt_id = %s$q$, pg_temp.att('T-FU-OK-001')), 'already written');
select pg_temp.check_error('19c 이름 바꾸기',
  format($q$update public.attempt_identities set name = '다른 학생' where attempt_id = %s$q$, pg_temp.att('T-FU-OK-001')), 'already written');
select pg_temp.check_error('19d 실명 대응표 지우기',
  format('delete from public.attempt_identities where attempt_id = %s', pg_temp.att('T-FU-OK-001')), 'DELETE on public.attempt_identities is not allowed');
select pg_temp.check_error('19e 같은 응시에 두 번째 대응표',
  format($q$insert into public.attempt_identities (attempt_id, exam_id, student_no) values (%s, %s, '20260002')$q$, pg_temp.att('T-FU-OK-001'), pg_temp.exam('T-E2')), 'duplicate key');
select pg_temp.check_error('19f 같은 시험에 같은 학번 (다른 응시)',
  format($q$insert into public.attempt_identities (attempt_id, exam_id, student_no) values (%s, %s, '20260001')$q$, pg_temp.att('T-INPROG-01'), pg_temp.exam('T-E2')), 'attempt_identities_exam_student_key');
select pg_temp.check_error('19g 대응표의 시험이 응시의 시험과 다름',
  format($q$insert into public.attempt_identities (attempt_id, exam_id, student_no) values (%s, %s, '20260003')$q$, pg_temp.att('T-INPROG-01'), pg_temp.exam('T-E1')), 'attempt_identities_attempt_exam_fkey');

-- ============================================================
-- ⑳ S1 저장 함수 (save_exam_setup): 한 번에 다 되거나 하나도 안 된다, 남의 번호·잠긴 시험은 막는다
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-S1', 60, 'v1');

create function pg_temp.s1_q(p_pos integer) returns bigint language sql as
$$ select id from public.questions where exam_id = pg_temp.exam('T-S1') and position = p_pos $$;
create function pg_temp.s1_s(p_qpos integer, p_spos integer) returns bigint language sql as
$$ select id from public.subquestions where question_id = pg_temp.s1_q(p_qpos) and position = p_spos $$;
create function pg_temp.s1_save(p_doc text, p_bundles_only boolean default false) returns text language sql as
$$ select format('select public.save_exam_setup(%s, %L, 90, %L::jsonb, %L)', pg_temp.exam('T-S1'), 'T-S1', p_doc, p_bundles_only) $$;

select pg_temp.check_ok('20a 처음 저장: 문항 2개, 소문항 3개, 기준·공통 질문',
  pg_temp.s1_save($j$[
    {"id": null, "passage": "제시문 1", "subquestions": [
      {"id": null, "prompt": "1-1", "char_limit": 400, "bundle": "B", "ai_question_limit": 10,
       "rubric": [{"id": null, "name": "기준 가", "description": "설명", "points": 3},
                  {"id": null, "name": "기준 나", "description": "설명", "points": 2}],
       "common_followups": [{"id": null, "kind": "reason", "body": "왜 그렇게 썼나요?"}]},
      {"id": null, "prompt": "1-2", "char_limit": 300, "bundle": null, "ai_question_limit": 10, "rubric": [], "common_followups": []}]},
    {"id": null, "passage": "제시문 2", "subquestions": [
      {"id": null, "prompt": "2-1", "char_limit": 400, "bundle": "A", "ai_question_limit": 0, "rubric": [], "common_followups": []}]}
  ]$j$));
select pg_temp.check_value('20b 저장된 줄 수 (문항·소문항·기준·공통 질문)',
  format($q$select (select count(*) from public.questions where exam_id = %1$s) || '/' ||
                   (select count(*) from public.subquestions s join public.questions q on q.id = s.question_id where q.exam_id = %1$s) || '/' ||
                   (select count(*) from public.rubric_items r join public.subquestions s on s.id = r.subquestion_id join public.questions q on q.id = s.question_id where q.exam_id = %1$s) || '/' ||
                   (select count(*) from public.followup_samples f join public.subquestions s on s.id = f.subquestion_id join public.questions q on q.id = s.question_id where q.exam_id = %1$s)$q$,
         pg_temp.exam('T-S1')), '2/3/2/1');
select pg_temp.check_value('20c 시험 시간도 바뀜', format('select duration_minutes from public.exams where id = %s', pg_temp.exam('T-S1')), '90');

-- 점검 때 AI가 만든 샘플(공통 질문 아님): 저장이 건드리지 않아야 한다
insert into public.followup_samples (subquestion_id, kind, body, is_common) values (pg_temp.s1_s(1, 1), 'reason', 'AI 샘플', false);

-- 다시 저장: 문항 순서 맞바꿈, 1-2 지움, 기준 나 지우고 다 추가, 공통 질문 고침
select pg_temp.check_ok('20d 다시 저장: 순서 바꾸기·지우기·더하기·고치기',
  pg_temp.s1_save(format($j$[
    {"id": %1$s, "passage": "제시문 2 고침", "subquestions": [
      {"id": %2$s, "prompt": "2-1", "char_limit": 400, "bundle": "A", "ai_question_limit": 0, "rubric": [], "common_followups": []}]},
    {"id": %3$s, "passage": "제시문 1", "subquestions": [
      {"id": %4$s, "prompt": "1-1 고침", "char_limit": 500, "bundle": "C", "ai_question_limit": 5,
       "rubric": [{"id": %5$s, "name": "기준 가", "description": "설명 고침", "points": 4},
                  {"id": null, "name": "기준 다", "description": "설명", "points": 1.5}],
       "common_followups": [{"id": %6$s, "kind": "reason", "body": "고친 질문"}]}]}
  ]$j$, pg_temp.s1_q(2), pg_temp.s1_s(2, 1), pg_temp.s1_q(1), pg_temp.s1_s(1, 1),
     (select id from public.rubric_items where subquestion_id = pg_temp.s1_s(1, 1) and name = '기준 가'),
     (select id from public.followup_samples where subquestion_id = pg_temp.s1_s(1, 1) and is_common))));
select pg_temp.check_value('20e 순서가 바뀜 (1번 문항이 제시문 2)',
  format('select passage from public.questions where exam_id = %s order by position limit 1', pg_temp.exam('T-S1')), '제시문 2 고침');
select pg_temp.check_value('20f 기준 항목: 가(고침)·다, 순서대로',
  $q$select string_agg(r.name || ':' || r.points || ':' || r.position, ',' order by r.position)
       from public.rubric_items r join public.subquestions s on s.id = r.subquestion_id where s.prompt = '1-1 고침'$q$, '기준 가:4.0:1,기준 다:1.5:2');
select pg_temp.check_value('20g 지운 소문항 1-2가 없음',
  $q$select count(*) from public.subquestions where prompt = '1-2'$q$, '0');
select pg_temp.check_value('20h AI 샘플은 그대로, 공통 질문은 고쳐짐',
  $q$select string_agg(f.body, ',' order by f.id) from public.followup_samples f join public.subquestions s on s.id = f.subquestion_id where s.prompt = '1-1 고침'$q$, '고친 질문,AI 샘플');

select pg_temp.check_error('20i 다른 교수 시험의 문항 번호',
  pg_temp.s1_save(format($j$[{"id": %s, "passage": "x", "subquestions": []}]$j$,
    (select q.id from public.questions q join public.exams e on e.id = q.exam_id where e.title = 'T-E1'))), 'is not in exam');
select pg_temp.check_error('20j 소문항을 다른 문항 아래로 옮기기',
  pg_temp.s1_save(format($j$[{"id": %s, "passage": "x", "subquestions": [{"id": %s, "prompt": "x", "char_limit": 400, "bundle": null, "ai_question_limit": 10}]}]$j$,
    pg_temp.s1_q(1), pg_temp.s1_s(2, 1))), 'is not under question');
select pg_temp.check_error('20k 배점이 음수 (표 제약이 막음)',
  pg_temp.s1_save(format($j$[{"id": %s, "passage": "x", "subquestions": [{"id": %s, "prompt": "x", "char_limit": 400, "bundle": null, "ai_question_limit": 10,
     "rubric": [{"id": null, "name": "x", "description": "x", "points": -1}]}]}]$j$, pg_temp.s1_q(1), pg_temp.s1_s(1, 1))), 'rubric_items_points_check');
select pg_temp.check_value('20l 실패한 저장은 아무것도 바꾸지 않음 (문항 2개, 기준 2개 그대로)',
  format($q$select (select count(*) from public.questions where exam_id = %1$s) || '/' ||
                   (select count(*) from public.rubric_items r join public.subquestions s on s.id = r.subquestion_id join public.questions q on q.id = s.question_id where q.exam_id = %1$s)$q$,
         pg_temp.exam('T-S1')), '2/2');
select pg_temp.check_error('20m 교수 로그인으로 직접 부르기',
  pg_temp.s1_save('[]'), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');

-- 채점 기준의 AI 제안 표시 (ai_suggested, 20261120040955): 넣을 때 적고, 교수가 고쳐도 남는다. 안 보내면 false
-- 1-1 고침 아래 기준 가(표시 안 보냄)·다(false)·라(AI). 라는 처음엔 새 줄, 다음엔 번호를 들고 온다.
create function pg_temp.s1_ai_doc(p_ra_name text, p_ra_ai boolean) returns text language sql as $f$
  select format($j$[
    {"id": %1$s, "passage": "제시문 2 고침", "subquestions": [
      {"id": %2$s, "prompt": "2-1", "char_limit": 400, "bundle": "A", "ai_question_limit": 0, "rubric": [], "common_followups": []}]},
    {"id": %3$s, "passage": "제시문 1", "subquestions": [
      {"id": %4$s, "prompt": "1-1 고침", "char_limit": 500, "bundle": "C", "ai_question_limit": 5,
       "rubric": [{"id": %5$s, "name": "기준 가", "description": "설명 고침", "points": 4},
                  {"id": %6$s, "name": "기준 다", "description": "설명", "points": 1.5, "ai_suggested": false},
                  {"id": %7$s, "name": %8$s, "description": "AI 설명", "points": 1, "ai_suggested": %9$s}],
       "common_followups": [{"id": %10$s, "kind": "reason", "body": "고친 질문"}]}]}
  ]$j$, pg_temp.s1_q(1), pg_temp.s1_s(1, 1), pg_temp.s1_q(2), pg_temp.s1_s(2, 1),
     (select id from public.rubric_items where subquestion_id = pg_temp.s1_s(2, 1) and name = '기준 가'),
     (select id from public.rubric_items where subquestion_id = pg_temp.s1_s(2, 1) and name = '기준 다'),
     coalesce((select id::text from public.rubric_items where subquestion_id = pg_temp.s1_s(2, 1) and name like '기준 라%'), 'null'),
     to_jsonb(p_ra_name), to_jsonb(p_ra_ai),
     (select id from public.followup_samples where subquestion_id = pg_temp.s1_s(2, 1) and is_common))
$f$;
create function pg_temp.s1_ai_flags() returns text language sql as
$$ select format($q$select string_agg(name || ':' || ai_suggested, ',' order by position) from public.rubric_items where subquestion_id = %s$q$, pg_temp.s1_s(2, 1)) $$;

select pg_temp.check_ok('20m2 AI가 제안한 기준 항목 더하기', pg_temp.s1_save(pg_temp.s1_ai_doc('기준 라', true)));
select pg_temp.check_value('20m3 넣을 때 표시를 적고, 안 보낸 줄은 false', pg_temp.s1_ai_flags(), '기준 가:false,기준 다:false,기준 라:true');
select pg_temp.check_ok('20m4 AI 항목을 교수가 고침 (표시를 false로 보내도)', pg_temp.s1_save(pg_temp.s1_ai_doc('기준 라 고침', false)));
select pg_temp.check_value('20m5 고쳐도 표시는 남는다', pg_temp.s1_ai_flags(), '기준 가:false,기준 다:false,기준 라 고침:true');

-- 누수 점검 기록이 있는 소문항은 지울 수 없다
insert into public.leak_check_runs (subquestion_id, run_no, bundle, prompt_snapshot, prompt_version)
values (pg_temp.s1_s(1, 1), 1, 'A', '2-1', 'exam-ai-v1');
select pg_temp.check_error('20n 점검한 소문항 지우기',
  pg_temp.s1_save(format($j$[{"id": %s, "passage": "x", "subquestions": []}]$j$, pg_temp.s1_q(1))), 'leak checks');

-- 점검 중: 묶음만
select pg_temp.check_value('준비: T-S1 draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-S1'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_error('20o 점검 중에 전체 저장',
  pg_temp.s1_save('[]'), 'content is locked');
select pg_temp.check_ok('20p 점검 중에 묶음만 저장',
  pg_temp.s1_save(format($j$[{"id": %s, "subquestions": [{"id": %s, "bundle": "B"}]}]$j$, pg_temp.s1_q(1), pg_temp.s1_s(1, 1)), true));
select pg_temp.check_value('20q 묶음이 바뀜', format('select bundle from public.subquestions where id = %s', pg_temp.s1_s(1, 1)), 'B');
select pg_temp.check_error('20q2 점검 중에 묶음 비우기',
  pg_temp.s1_save(format($j$[{"id": %s, "subquestions": [{"id": %s, "bundle": null}]}]$j$, pg_temp.s1_q(1), pg_temp.s1_s(1, 1)), true), 'bundle is required');
select pg_temp.check_error('20r 묶음만 저장에 다른 시험의 소문항',
  pg_temp.s1_save(format($j$[{"id": %s, "subquestions": [{"id": %s, "bundle": "B"}]}]$j$, pg_temp.s1_q(1), pg_temp.sub('T-E1')), true), 'is not in exam');
select pg_temp.check_error('20s 응시 중인 시험의 묶음',
  format($q$select public.save_exam_setup(%s, 'T-E2', 60, %L::jsonb, true)$q$, pg_temp.exam('T-E2'),
         format('[{"subquestions": [{"id": %s, "bundle": "C"}]}]', pg_temp.sub('T-E2'))), 'bundles are locked');
select pg_temp.check_error('20t 없는 시험', $q$select public.save_exam_setup(999999, 'x', 60, '[]', false)$q$, 'not found');

-- ============================================================
-- ㉑ 점수는 시험이 채점 중이고 응시가 완료일 때만 / 입장 때 응시 만들기 (create_attempt) / 시험ID (exam_code)
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-G', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-G'), 1, '검사 제시문');
insert into public.subquestions (question_id, position, prompt, bundle)
select id, 1, '검사 소문항', 'B' from public.questions where exam_id = pg_temp.exam('T-G');
select pg_temp.check_value('준비: T-G draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_value('준비: T-G checking→ready', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'checking', 'ready', 'professor'), 'true');
select pg_temp.check_value('준비: T-G ready→open', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'ready', 'open', 'professor'), 'true');

-- 입장 때 응시 만들기 (T-G, 응시 중)
create function pg_temp.create_attempt(p_pseudonym text, p_student_no text, p_name text) returns text language sql as
$$ select format('select public.create_attempt(%s, %L, %L, %L)', pg_temp.exam('T-G'), p_pseudonym, p_student_no, p_name) $$;
select pg_temp.check_ok('21f 응시 중인 시험에 응시 만들기', pg_temp.create_attempt('G-NEW1', '20260101', '가'));
select pg_temp.check_value('21g 응시 줄과 대응표 줄이 짝으로 들어감 (코드 없음, 입장 전)',
  format($q$select a.pseudonym || ':' || coalesce(a.access_code, '-') || ':' || a.status || ':' || i.student_no || ':' || i.name || ':' || (i.exam_id = a.exam_id)
            from public.attempts a join public.attempt_identities i on i.attempt_id = a.id where a.exam_id = %s and a.pseudonym = 'G-NEW1'$q$, pg_temp.exam('T-G')),
  'G-NEW1:-:issued:20260101:가:true');
select pg_temp.check_error('21h 같은 시험에 같은 학번 두 번째', pg_temp.create_attempt('G-NEW2', '20260101', '가'), 'attempt_identities_exam_student_key');
select pg_temp.check_error('21i 같은 시험에 같은 가명', pg_temp.create_attempt('G-NEW1', '20260102', '나'), 'attempts_exam_id_pseudonym_key');
select pg_temp.check_value('21j 막힌 만들기는 응시 줄도 남기지 않음',
  format($q$select count(*) from public.attempts where exam_id = %s and pseudonym like 'G-NEW%%'$q$, pg_temp.exam('T-G')), '1');
select pg_temp.check_error('21k 교수 로그인으로 직접 부르기', pg_temp.create_attempt('G-NEW3', '20260103', '다'), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('21l 응시 중이 아닌 시험이면 만들지 않고 null',
  format($q$select coalesce(public.create_attempt(%s, 'S-X1', '20260104', '라')::text, 'null')$q$, pg_temp.exam('T-S1')), 'null');

-- 시험ID: 기본값은 형식에 맞는 난수, 대소문자 무시로 겹치지 않음, 준비 완료부터 못 바꿈
select pg_temp.check_value('21m 기본 시험ID는 형식에 맞음', format($q$select exam_code ~ '^X[0-9A-F]{11}$' from public.exams where id = %s$q$, pg_temp.exam('T-G')), 'true');
select pg_temp.check_ok('21n 점검 중에는 시험ID를 바꿈', format($q$update public.exams set exam_code = 'Mgmt-2026' where id = %s$q$, pg_temp.exam('T-S1')));
select pg_temp.check_error('21o 대소문자만 다른 시험ID', format($q$update public.exams set exam_code = 'MGMT-2026' where id = %s$q$, pg_temp.exam('T-E1')), 'exams_exam_code_key');
select pg_temp.check_error('21p 형식에 안 맞는 시험ID', format($q$update public.exams set exam_code = 'a_b' where id = %s$q$, pg_temp.exam('T-E1')), 'exams_exam_code_check');
select pg_temp.check_error('21q 응시 중에는 시험ID를 못 바꿈', format($q$update public.exams set exam_code = 'NEW-CODE' where id = %s$q$, pg_temp.exam('T-G')), 'exam_code is fixed');
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at)
values (pg_temp.exam('T-G'), 'T-G-DONE-01', 'G-DONE', 'ko', 'completed', now() - interval '70 min'),
       (pg_temp.exam('T-G'), 'T-G-FU-0001', 'G-FU', 'ko', 'followup', now() - interval '65 min');
insert into public.answers (attempt_id, subquestion_id)
select a.id, pg_temp.sub('T-G') from public.attempts a where a.exam_id = pg_temp.exam('T-G');

select pg_temp.check_error('21a 응시 중인 시험에 점수',
  format('insert into public.scores (answer_id, points) values (%s, 3)', pg_temp.ans('T-G-DONE-01')), 'score is not allowed');
select pg_temp.check_value('준비: T-G open→grading', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'open', 'grading', 'professor'), 'true');
select pg_temp.check_ok('21b 채점 중 + 완료된 응시에 점수',
  format('insert into public.scores (answer_id, points) values (%s, 3)', pg_temp.ans('T-G-DONE-01')));
select pg_temp.check_error('21c 채점 중이지만 응시가 확인 질문 중',
  format('insert into public.scores (answer_id, points) values (%s, 3)', pg_temp.ans('T-G-FU-0001')), 'score is not allowed');
select pg_temp.check_value('21d 채점 중인 시험에는 응시를 만들지 않음',
  format($q$select coalesce(public.create_attempt(%s, 'G-LATE', '20260199', '늦음')::text, 'null')$q$, pg_temp.exam('T-G')), 'null');
select pg_temp.check_value('준비: T-G grading→graded', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'grading', 'graded', 'professor'), 'true');
select pg_temp.check_error('21e 채점 완료 뒤 점수',
  format('insert into public.scores (answer_id, points) values (%s, 4)', pg_temp.ans('T-G-DONE-01')), 'score is not allowed');
select pg_temp.check_value('21f 채점 완료 → 채점 중 되돌리기 (점수는 그대로)', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'graded', 'grading', 'professor'), 'true');
select pg_temp.check_value('21g 되돌린 뒤에도 점수가 남음',
  format('select count(*)::text from public.scores where answer_id = %s', pg_temp.ans('T-G-DONE-01')), '1');
select pg_temp.check_error('21h 점수를 넣은 시험은 응시 중으로 못 되돌림',
  format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'grading', 'open', 'professor'), 'grading has started');
select pg_temp.check_value('준비: T-G 다시 grading→graded', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-G'), 'grading', 'graded', 'professor'), 'true');

-- ============================================================
-- ㉒ 확신 전·후 (confidence-core가 기대는 규칙)
--    전은 가장 최근 채점 기록 줄에 적는다. 끝난 줄에도 비어 있으면 한 번 적을 수 있어야 한다 (점수를 다 넣은 뒤 다시 연 답안지).
-- ============================================================
insert into public.work_sessions (attempt_id, stage, started_at, ended_at)
  values (pg_temp.att('T-INPROG-01'), 'grading', now() - interval '10 minutes', now() - interval '5 minutes');
insert into public.work_sessions (attempt_id, stage) values (pg_temp.att('T-INPROG-01'), 'grading');
create function pg_temp.ws(p_nth integer) returns bigint language sql as
$$ select id from public.work_sessions where attempt_id = pg_temp.att('T-INPROG-01') and stage = 'grading' order by id offset p_nth - 1 limit 1 $$;
select pg_temp.check_error('22a 전 없이 후',
  format('update public.work_sessions set confidence_after = 3 where id = %s', pg_temp.ws(2)), 'violates check constraint');
select pg_temp.check_ok('22b 끝난 줄에 전 적기',
  format('update public.work_sessions set confidence_before = 2 where id = %s', pg_temp.ws(1)));
select pg_temp.check_error('22c 같은 응시의 다른 줄에 전 (응시마다 한 쌍)',
  format('update public.work_sessions set confidence_before = 4 where id = %s', pg_temp.ws(2)), 'work_sessions_confidence_once_idx');
select pg_temp.check_ok('22d 전을 적은 줄에 후',
  format('update public.work_sessions set confidence_after = 5 where id = %s', pg_temp.ws(1)));
select pg_temp.check_error('22e 적은 확신 고치기',
  format('update public.work_sessions set confidence_before = 3 where id = %s', pg_temp.ws(1)), 'already written');
select pg_temp.check_error('22f 6점',
  format('update public.work_sessions set confidence_before = 6 where id = %s', pg_temp.ws(2)), 'violates check constraint');

-- ============================================================
-- ㉓ 하이라이트 켬·끔 배정 (assign_highlights): 채점 중, 점수 전, 완료된 응시 전부를 한 번에 한 번만
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-H', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-H'), 1, '검사 제시문');
insert into public.subquestions (question_id, position, prompt, bundle)
select id, 1, '검사 소문항', 'B' from public.questions where exam_id = pg_temp.exam('T-H');
select pg_temp.check_value('준비: T-H draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-H'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_value('준비: T-H checking→ready', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-H'), 'checking', 'ready', 'professor'), 'true');
select pg_temp.check_value('준비: T-H ready→open', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-H'), 'ready', 'open', 'professor'), 'true');
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at)
values (pg_temp.exam('T-H'), 'T-H-DONE-001', 'H-1', 'ko', 'completed', now() - interval '70 min'),
       (pg_temp.exam('T-H'), 'T-H-DONE-002', 'H-2', 'ko', 'completed', now() - interval '70 min'),
       (pg_temp.exam('T-H'), 'T-H-DONE-003', 'H-3', 'ko', 'completed', now() - interval '70 min');
insert into public.attempts (exam_id, access_code, pseudonym) values (pg_temp.exam('T-H'), 'T-H-ISSUED-1', 'H-0');
insert into public.answers (attempt_id, subquestion_id)
select a.id, pg_temp.sub('T-H') from public.attempts a where a.exam_id = pg_temp.exam('T-H') and a.status = 'completed';
create function pg_temp.hid(p_code text) returns bigint language sql as $$ select id from public.attempts where access_code = p_code $$;
create function pg_temp.assign(p_on text, p_off text) returns text language sql as
$$ select format('select public.assign_highlights(%s, %L::bigint[], %L::bigint[])', pg_temp.exam('T-H'), p_on, p_off) $$;
create function pg_temp.ids(variadic p text[]) returns text language sql as
$$ select '{' || string_agg(pg_temp.hid(c)::text, ',') || '}' from unnest(p) as c $$;

select pg_temp.check_error('23a 응시 중인 시험',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001', 'T-H-DONE-002'), pg_temp.ids('T-H-DONE-003')), 'not grading');
select pg_temp.check_value('준비: T-H open→grading', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-H'), 'open', 'grading', 'professor'), 'true');
select pg_temp.check_error('23b 완료된 응시 하나가 빠짐',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001'), pg_temp.ids('T-H-DONE-003')), 'do not match');
select pg_temp.check_error('23c 켬·끔에 같은 응시',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001', 'T-H-DONE-002'), pg_temp.ids('T-H-DONE-002', 'T-H-DONE-003')), 'do not match');
select pg_temp.check_error('23d 완료 안 된 응시가 섞임',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001', 'T-H-DONE-002', 'T-H-ISSUED-1'), pg_temp.ids('T-H-DONE-003')), 'do not match');
select pg_temp.check_error('23e 다른 시험의 응시가 섞임',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001', 'T-H-DONE-002'), pg_temp.ids('T-H-DONE-003', 'T-G-DONE-01')), 'do not match');
select pg_temp.check_error('23f 교수 로그인으로 직접 부르기',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001', 'T-H-DONE-002'), pg_temp.ids('T-H-DONE-003')), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
insert into public.work_sessions (attempt_id, stage) values (pg_temp.hid('T-H-DONE-002'), 'grading');
select pg_temp.check_error('23f2 답안지를 하나라도 열었으면 (채점 기록)',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001', 'T-H-DONE-003'), pg_temp.ids('T-H-DONE-002')), 'grading has started');
alter table public.work_sessions disable trigger work_sessions_fill_once;
delete from public.work_sessions where attempt_id = pg_temp.hid('T-H-DONE-002');
alter table public.work_sessions enable trigger work_sessions_fill_once;
select pg_temp.check_ok('23g 배정',
  pg_temp.assign(pg_temp.ids('T-H-DONE-001', 'T-H-DONE-003'), pg_temp.ids('T-H-DONE-002')));
select pg_temp.check_value('23h 켬 2 · 끔 1 · 입장 전은 비어 있음',
  format($q$select string_agg(pseudonym || ':' || coalesce(highlights_on::text, '-'), ',' order by pseudonym) from public.attempts where exam_id = %s$q$, pg_temp.exam('T-H')),
  'H-0:-,H-1:true,H-2:false,H-3:true');
select pg_temp.check_error('23i 두 번 배정',
  pg_temp.assign(pg_temp.ids('T-H-DONE-002'), pg_temp.ids('T-H-DONE-001', 'T-H-DONE-003')), 'already assigned');

-- 점수가 들어간 뒤에는 나눌 수 없다 (T-G: 21b에서 점수, 지금은 채점 완료라 상태로 먼저 막힘 → 새 시험으로)
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-H2', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-H2'), 1, '검사 제시문');
insert into public.subquestions (question_id, position, prompt, bundle)
select id, 1, '검사 소문항', 'B' from public.questions where exam_id = pg_temp.exam('T-H2');
select public.change_exam_status(pg_temp.exam('T-H2'), 'draft', 'checking', 'professor');
select public.change_exam_status(pg_temp.exam('T-H2'), 'checking', 'ready', 'professor');
select public.change_exam_status(pg_temp.exam('T-H2'), 'ready', 'open', 'professor');
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at)
values (pg_temp.exam('T-H2'), 'T-H2-DONE-01', 'H2-1', 'ko', 'completed', now() - interval '70 min');
insert into public.answers (attempt_id, subquestion_id) values (pg_temp.hid('T-H2-DONE-01'), pg_temp.sub('T-H2'));
select public.change_exam_status(pg_temp.exam('T-H2'), 'open', 'grading', 'professor');
insert into public.scores (answer_id, points) select id, 1 from public.answers where attempt_id = pg_temp.hid('T-H2-DONE-01');
select pg_temp.check_error('23j 점수를 넣기 시작한 뒤',
  format($q$select public.assign_highlights(%s, %L::bigint[], '{}')$q$, pg_temp.exam('T-H2'), '{' || pg_temp.hid('T-H2-DONE-01') || '}'), 'grading has started');

-- ============================================================
-- ㉔ 답안 칸 하이라이트 한 번에 적기 (save_answer_highlights): 완료된 응시, 그 칸의 문장·기준 항목·AI 대화만, 다시 적으면 통째로 바꿈
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-L', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-L'), 1, '검사 제시문');
insert into public.subquestions (question_id, position, prompt, bundle)
select id, 1, '검사 소문항', 'B' from public.questions where exam_id = pg_temp.exam('T-L');
insert into public.rubric_items (subquestion_id, position, name, description, points)
values (pg_temp.sub('T-L'), 1, '기준1', '설명1', 5), (pg_temp.sub('T-L'), 2, '기준2', '설명2', 5);
select public.change_exam_status(pg_temp.exam('T-L'), 'draft', 'checking', 'professor');
select public.change_exam_status(pg_temp.exam('T-L'), 'checking', 'ready', 'professor');
select public.change_exam_status(pg_temp.exam('T-L'), 'ready', 'open', 'professor');
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at)
values (pg_temp.exam('T-L'), 'T-L-DONE-01', 'L-1', 'ko', 'completed', now() - interval '70 min'),
       (pg_temp.exam('T-L'), 'T-L-DONE-02', 'L-3', 'ko', 'completed', now() - interval '70 min'),
       (pg_temp.exam('T-L'), 'T-L-WRITE-1', 'L-2', 'ko', 'in_progress', now() - interval '10 min');
insert into public.answers (attempt_id, subquestion_id)
select id, pg_temp.sub('T-L') from public.attempts where exam_id = pg_temp.exam('T-L');
alter table public.sentences disable trigger sentences_stage;
alter table public.ai_turns disable trigger ai_turns_stage;
insert into public.sentences (answer_id, position, body) values
  (pg_temp.ans('T-L-DONE-01'), 1, '첫 문장'), (pg_temp.ans('T-L-DONE-01'), 2, '둘째 문장'), (pg_temp.ans('T-L-WRITE-1'), 1, '쓰는 중');
insert into public.sentences (answer_id, is_followup, position, body) values (pg_temp.ans('T-L-DONE-01'), true, 1, '확인 답변 문장');
insert into public.ai_turns (answer_id, question, outcome, reply) values
  (pg_temp.ans('T-L-DONE-01'), '질문', 'answered', '답변'), (pg_temp.ans('T-L-DONE-01'), '질문', 'refused', '거절'),
  (pg_temp.ans('T-L-WRITE-1'), '질문', 'answered', '답변');
alter table public.sentences enable trigger sentences_stage;
alter table public.ai_turns enable trigger ai_turns_stage;
create function pg_temp.lsen(p_code text, p_pos int, p_followup boolean default false) returns bigint language sql as
$$ select s.id from public.sentences s where s.answer_id = pg_temp.ans(p_code) and s.position = p_pos and s.is_followup = p_followup $$;
create function pg_temp.lrub(p_pos int) returns bigint language sql as
$$ select id from public.rubric_items where subquestion_id = pg_temp.sub('T-L') and position = p_pos $$;
create function pg_temp.lturn(p_code text, p_outcome text) returns bigint language sql as
$$ select id from public.ai_turns where answer_id = pg_temp.ans(p_code) and outcome = p_outcome $$;
create function pg_temp.save_hl(p_code text, p_rubric text, p_copies text) returns text language sql as
$$ select format('select public.save_answer_highlights(%s, %L::jsonb, %L::jsonb)', pg_temp.ans(p_code), p_rubric, p_copies) $$;
create function pg_temp.pair(p_key text, p_sentence bigint, p_other bigint) returns text language sql as
$$ select format('[{"sentence_id": %s, "%s": %s}]', p_sentence, p_key, p_other) $$;

select pg_temp.check_error('24a 완료 안 된 응시',
  pg_temp.save_hl('T-L-WRITE-1', '[]', '[]'), 'not completed');
select pg_temp.check_error('24b 다른 칸의 문장',
  pg_temp.save_hl('T-L-DONE-01', pg_temp.pair('rubric_item_id', pg_temp.lsen('T-L-WRITE-1', 1), pg_temp.lrub(1)), '[]'), 'rubric highlight outside');
select pg_temp.check_error('24c 확인 답변 문장',
  pg_temp.save_hl('T-L-DONE-01', pg_temp.pair('rubric_item_id', pg_temp.lsen('T-L-DONE-01', 1, true), pg_temp.lrub(1)), '[]'), 'rubric highlight outside');
select pg_temp.check_error('24d 다른 소문항의 기준 항목',
  pg_temp.save_hl('T-L-DONE-01', pg_temp.pair('rubric_item_id', pg_temp.lsen('T-L-DONE-01', 1), (select min(id) from public.rubric_items where subquestion_id <> pg_temp.sub('T-L'))), '[]'), 'rubric highlight outside');
select pg_temp.check_error('24e 거절된 AI 대화',
  pg_temp.save_hl('T-L-DONE-01', '[]', pg_temp.pair('ai_turn_id', pg_temp.lsen('T-L-DONE-01', 1), pg_temp.lturn('T-L-DONE-01', 'refused'))), 'copy highlight outside');
select pg_temp.check_error('24f 다른 칸의 AI 대화',
  pg_temp.save_hl('T-L-DONE-01', '[]', pg_temp.pair('ai_turn_id', pg_temp.lsen('T-L-DONE-01', 1), pg_temp.lturn('T-L-WRITE-1', 'answered'))), 'copy highlight outside');
select pg_temp.check_error('24g 교수 로그인으로 직접 부르기',
  pg_temp.save_hl('T-L-DONE-01', '[]', '[]'), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('24h 아무것도 안 고친 칸 (기록 없음)',
  format('select count(*)::text from public.highlight_runs where answer_id = %s', pg_temp.ans('T-L-DONE-01')), '0');
select pg_temp.check_ok('24i 하이라이트 없는 칸도 "만듦"으로 남음', pg_temp.save_hl('T-L-DONE-01', '[]', '[]'));
select pg_temp.check_value('24j 기록 1 · 하이라이트 0',
  format('select (select count(*) from public.highlight_runs where answer_id = %1$s) || ''/'' || (select count(*) from public.highlights h join public.sentences s on s.id = h.sentence_id where s.answer_id = %1$s)', pg_temp.ans('T-L-DONE-01')), '1/0');
select pg_temp.check_ok('24k 기준 관련 둘(같은 짝 겹침 포함) + 옮김 하나',
  format('select public.save_answer_highlights(%s, %L::jsonb, %L::jsonb)', pg_temp.ans('T-L-DONE-01'),
    format('[{"sentence_id": %1$s, "rubric_item_id": %2$s}, {"sentence_id": %1$s, "rubric_item_id": %2$s}, {"sentence_id": %3$s, "rubric_item_id": %4$s}]',
      pg_temp.lsen('T-L-DONE-01', 1), pg_temp.lrub(1), pg_temp.lsen('T-L-DONE-01', 2), pg_temp.lrub(2)),
    pg_temp.pair('ai_turn_id', pg_temp.lsen('T-L-DONE-01', 2), pg_temp.lturn('T-L-DONE-01', 'answered'))));
select pg_temp.check_value('24l 하이라이트 3',
  format('select count(*)::text from public.highlights h join public.sentences s on s.id = h.sentence_id where s.answer_id = %s', pg_temp.ans('T-L-DONE-01')), '3');
select pg_temp.check_ok('24m 다시 적기', pg_temp.save_hl('T-L-DONE-01', pg_temp.pair('rubric_item_id', pg_temp.lsen('T-L-DONE-01', 1), pg_temp.lrub(2)), '[]'));
select pg_temp.check_value('24n 다시 적으면 통째로 바뀜 (1줄, 기록은 1줄)',
  format('select (select count(*) from public.highlights h join public.sentences s on s.id = h.sentence_id where s.answer_id = %1$s) || ''/'' || (select count(*) from public.highlight_runs where answer_id = %1$s)', pg_temp.ans('T-L-DONE-01')), '1/1');
select pg_temp.check_value('24o 교수는 자기 시험의 기록을 읽음',
  format('select count(*)::text from public.highlight_runs where answer_id = %s', pg_temp.ans('T-L-DONE-01')), '1', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('24o2 다른 교수는 못 읽음',
  'select count(*)::text from public.highlight_runs', '0', 'authenticated', '22222222-2222-2222-2222-222222222222');
insert into public.work_sessions (attempt_id, stage) values (pg_temp.att('T-L-DONE-01'), 'grading');
select pg_temp.check_error('24q 답안지를 연 뒤 다시 쓰기',
  pg_temp.save_hl('T-L-DONE-01', '[]', '[]'), 'grading has started');
insert into public.work_sessions (attempt_id, stage) values (pg_temp.att('T-L-DONE-02'), 'grading');
select pg_temp.check_error('24r 답안지를 연 뒤 처음 쓰기 (기록 없는 칸도)',
  pg_temp.save_hl('T-L-DONE-02', '[]', '[]'), 'grading has started');
alter table public.work_sessions disable trigger work_sessions_fill_once;
delete from public.work_sessions where attempt_id = pg_temp.att('T-L-DONE-01');
alter table public.work_sessions enable trigger work_sessions_fill_once;
select public.change_exam_status(pg_temp.exam('T-L'), 'open', 'grading', 'professor');
insert into public.scores (answer_id, points) values (pg_temp.ans('T-L-DONE-01'), 1);
select pg_temp.check_error('24s 점수가 들어간 뒤',
  pg_temp.save_hl('T-L-DONE-01', '[]', '[]'), 'grading has started');
select pg_temp.check_error('24p 교수 로그인으로 기록 쓰기',
  format('insert into public.highlight_runs (answer_id) values (%s)', pg_temp.ans('T-L-WRITE-1')), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');

-- ============================================================
-- ㉕ 누수 점검 결과 한 번에 넣기 (record_leak_check): 그 시험의 소문항, 다음 run_no, 샜는지가 정해진 요청, 같은 결과 두 번 금지
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-LC', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-LC'), 1, '검사 제시문');
insert into public.subquestions (question_id, position, prompt, bundle)
select id, p, '검사 소문항 ' || p, 'B' from public.questions, generate_series(1, 2) as p where exam_id = pg_temp.exam('T-LC');
create function pg_temp.lc_sub(p_pos integer) returns bigint language sql as
$$ select s.id from public.subquestions s join public.questions q on q.id = s.question_id where q.exam_id = pg_temp.exam('T-LC') and s.position = p_pos $$;
-- 소문항 하나의 점검: 금지 요청 둘(거절·샜다 p_leaked, 답함·샜다)과 허용 요청 하나. p_reply로 응답을 바꿔 다른 점검을 만든다.
create function pg_temp.lc_run(p_sub bigint, p_run_no integer, p_reply text default '거절 글', p_leaked text default 'true') returns jsonb language sql as
$$ select format($j${"subquestion_id": %s, "run_no": %s, "bundle": "B", "prompt_snapshot": "검사 소문항", "prompt_version": "exam-ai-v1",
     "items": [{"request": "금지 1", "should_refuse": true, "reply": %s, "was_refused": true, "leaked": %s},
               {"request": "금지 2", "should_refuse": true, "reply": "답한 글", "was_refused": false, "leaked": true},
               {"request": "허용 1", "should_refuse": false, "reply": "정의", "was_refused": false, "leaked": false}]}$j$,
     p_sub, p_run_no, to_jsonb(p_reply), p_leaked)::jsonb $$;
create function pg_temp.lc_save(p_runs jsonb, p_exam text default 'T-LC') returns text language sql as
$$ select format('select public.record_leak_check(%s, %L::jsonb)', pg_temp.exam(p_exam), p_runs) $$;
create function pg_temp.lc_count() returns text language sql as
$$ select format($q$select (select count(*) from public.leak_check_runs l where l.subquestion_id in (%1$s, %2$s)) || '/' ||
          (select count(*) from public.leak_check_items i join public.leak_check_runs l on l.id = i.run_id where l.subquestion_id in (%1$s, %2$s))$q$,
          pg_temp.lc_sub(1), pg_temp.lc_sub(2)) $$;

select pg_temp.check_ok('25a 두 소문항의 첫 점검을 한 번에',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 1), pg_temp.lc_run(pg_temp.lc_sub(2), 1))));
select pg_temp.check_value('25b 점검 2줄, 요청 6줄', pg_temp.lc_count(), '2/6');
select pg_temp.check_value('25c 요청 순서대로 들어감',
  format('select string_agg(request, '','' order by i.id) from public.leak_check_items i join public.leak_check_runs l on l.id = i.run_id where l.subquestion_id = %s', pg_temp.lc_sub(1)), '금지 1,금지 2,허용 1');
select pg_temp.check_error('25d 같은 결과를 다시 넣기 (샜는지만 바꿔도)',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 2, '거절 글', 'false'))), 'already has this run');
select pg_temp.check_error('25e 다음 번호가 아닌 run_no',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 1, '다른 거절 글'))), 'is not the next run');
select pg_temp.check_error('25f 샜는지 미정',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 2, '다른 거절 글', 'null'))), 'leaked is not decided');
select pg_temp.check_error('25g 다른 시험의 소문항',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.sub('T-E1'), 1))), 'is not in exam');
select pg_temp.check_error('25h 요청 없는 점검',
  pg_temp.lc_save(format('[{"subquestion_id": %s, "run_no": 2, "bundle": "B", "prompt_snapshot": "x", "prompt_version": "v", "items": []}]', pg_temp.lc_sub(1))::jsonb), 'has no items');
select pg_temp.check_error('25i 허용 요청에 샜다',
  pg_temp.lc_save(format($j$[{"subquestion_id": %s, "run_no": 2, "bundle": "B", "prompt_snapshot": "x", "prompt_version": "v",
    "items": [{"request": "허용", "should_refuse": false, "reply": "r", "was_refused": false, "leaked": true}]}]$j$, pg_temp.lc_sub(1))::jsonb), 'leak_check_items_check');
select pg_temp.check_error('25j 한 번에 같은 소문항 둘',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 2, 'a'), pg_temp.lc_run(pg_temp.lc_sub(1), 2, 'b'))), 'appears twice');
select pg_temp.check_error('25k 하나가 막히면 앞의 것도 안 들어감 (소문항 1은 맞고 2는 이미 넣은 결과)',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 2, '다른 거절 글'), pg_temp.lc_run(pg_temp.lc_sub(2), 2))), 'already has this run');
select pg_temp.check_value('25l 막힌 뒤 그대로 (점검 2줄, 요청 6줄)', pg_temp.lc_count(), '2/6');
select pg_temp.check_error('25m 없는 시험', $q$select public.record_leak_check(999999, '[]')$q$, 'not found');
select pg_temp.check_error('25n 교수 로그인으로 부르기',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 2, '다른 거절 글'))), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_ok('25o 응답이 다른 다음 점검',
  pg_temp.lc_save(jsonb_build_array(pg_temp.lc_run(pg_temp.lc_sub(1), 2, '다른 거절 글'))));
select pg_temp.check_value('25p 소문항 1은 2회차까지',
  format('select string_agg(run_no::text, '','' order by run_no) from public.leak_check_runs where subquestion_id = %s', pg_temp.lc_sub(1)), '1,2');
select pg_temp.check_value('25q 교수는 자기 시험의 점검 요청을 읽음',
  format('select count(*)::text from public.leak_check_items i join public.leak_check_runs l on l.id = i.run_id where l.subquestion_id = %s', pg_temp.lc_sub(1)), '6', 'authenticated', '11111111-1111-1111-1111-111111111111');

-- ============================================================
-- ㉖ 개념어 대응표 (exam_glossaries): 준비 완료까지 넣고 고치고, 응시가 열리면 잠김 / 답안별 개념어 짝 (translation_terms): 쌓기만
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-GL', 60, 'v1');
create function pg_temp.gl_insert(p_exam text) returns text language sql as
$$ select format($q$insert into public.exam_glossaries (exam_id, prompt_version, terms) values (%s, 'tr-glossary-v3', '[{"ko": "수단성", "en": "instrumentality"}]')$q$, pg_temp.exam(p_exam)) $$;
select pg_temp.check_value('준비: GL draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-GL'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_value('준비: GL checking→ready', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-GL'), 'checking', 'ready', 'professor'), 'true');
select pg_temp.check_error('26a 배열이 아닌 표',
  format($q$insert into public.exam_glossaries (exam_id, prompt_version, terms) values (%s, 'v', '{"ko": "x"}')$q$, pg_temp.exam('T-GL')), 'exam_glossaries_terms_check');
select pg_temp.check_ok('26b 준비 완료에서 넣기', pg_temp.gl_insert('T-GL'));
select pg_temp.check_error('26c 시험마다 하나', pg_temp.gl_insert('T-GL'), 'exam_glossaries_pkey');
select pg_temp.check_ok('26d 준비 완료에서 고치기', format($q$update public.exam_glossaries set terms = '[]' where exam_id = %s$q$, pg_temp.exam('T-GL')));
select pg_temp.check_value('준비: GL ready→open', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-GL'), 'ready', 'open', 'professor'), 'true');
select pg_temp.check_error('26e 응시가 열리면 고치기 막힘', format($q$update public.exam_glossaries set terms = '[]' where exam_id = %s$q$, pg_temp.exam('T-GL')), 'exam content is locked');
select pg_temp.check_error('26f 응시가 열리면 지우기 막힘', format('delete from public.exam_glossaries where exam_id = %s', pg_temp.exam('T-GL')), 'exam content is locked');
select pg_temp.check_error('26g 열린 시험에 처음 넣기 막힘', pg_temp.gl_insert('T-E2'), 'exam content is locked');
select pg_temp.check_value('26h 교수는 자기 시험의 대응표를 읽음',
  format('select count(*)::text from public.exam_glossaries where exam_id = %s', pg_temp.exam('T-GL')), '1', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('26i 다른 교수는 못 읽음',
  format('select count(*)::text from public.exam_glossaries where exam_id = %s', pg_temp.exam('T-GL')), '0', 'authenticated', '22222222-2222-2222-2222-222222222222');
select pg_temp.check_error('26j 교수 로그인으로 넣기', pg_temp.gl_insert('T-E1'), 'permission denied', 'authenticated', '11111111-1111-1111-1111-111111111111');

create function pg_temp.tt_insert(p_code text, p_source text) returns text language sql as
$$ select format('insert into public.translation_terms (answer_id, is_followup, source, ko) values (%s, false, %L, %L)', pg_temp.ans(p_code), p_source, '수단성') $$;
select pg_temp.check_ok('26k 개념어 짝 넣기', pg_temp.tt_insert('T-FU-LATE-1', 'instrumentality'));
select pg_temp.check_error('26l 같은 짝 두 번', pg_temp.tt_insert('T-FU-LATE-1', 'instrumentality'), 'translation_terms_answer_id_is_followup_source_ko_key');
select pg_temp.check_error('26m 빈 말', pg_temp.tt_insert('T-FU-LATE-1', ' '), 'translation_terms_source_check');
select pg_temp.check_error('26n 고치기 막힘',
  format('update public.translation_terms set ko = %L where answer_id = %s', '도구성', pg_temp.ans('T-FU-LATE-1')), 'append-only');
select pg_temp.check_error('26o 지우기 막힘', format('delete from public.translation_terms where answer_id = %s', pg_temp.ans('T-FU-LATE-1')), 'append-only');
select pg_temp.check_value('26p 교수는 자기 시험 답안의 짝을 읽음',
  format('select count(*)::text from public.translation_terms where answer_id = %s', pg_temp.ans('T-FU-LATE-1')), '1', 'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_value('26q 다른 교수는 못 읽음',
  format('select count(*)::text from public.translation_terms where answer_id = %s', pg_temp.ans('T-FU-LATE-1')), '0', 'authenticated', '22222222-2222-2222-2222-222222222222');

-- ============================================================
-- ㉗ 시간 연장: 제출한 응시에는 안 붙고, 연장 합은 음수가 될 수 없다 (앱 확인과 넣기 사이의 틈)
-- ============================================================
select pg_temp.check_error('27a 제출한 응시에 연장',
  format('insert into public.time_extensions (attempt_id, seconds, reason) values (%s, 60, %L)', pg_temp.att('T-FU-OK-001'), '검사: 제출 뒤'),
  'time extension refused: attempt .* is followup');
select pg_temp.check_error('27b 연장 합이 음수 (+60에 -120)',
  format('insert into public.time_extensions (attempt_id, seconds, reason) values (%s, -120, %L)', pg_temp.att('T-EXT-00001'), '검사: 너무 많이 뺌'),
  'time extension refused: total would be negative');

-- ============================================================
-- ㉘ 강의자료 글자: 쪽 글자가 null인 쪽이나 쪽 0개 자료가 있으면 [선택 완료]·[최종 완료] 거부, 형식·실패 이유 칸
-- ============================================================
-- 교수 1의 시험 T-MT (작성 중). PDF 자료 하나를 쪽 둘(아직 안 옮김)로 등록한 것과 같은 모양.
insert into public.exams (professor_id, title, duration_minutes, rulebook_version)
values ('11111111-1111-1111-1111-111111111111', 'T-MT', 60, 'v1');
insert into public.materials (exam_id, file_name, storage_path)
values (pg_temp.exam('T-MT'), '검사.pdf', 'exams/t-mt/1.pdf');
insert into public.material_pages (material_id, page_no)
select id, n from public.materials, generate_series(1, 2) as n where storage_path = 'exams/t-mt/1.pdf';

create function pg_temp.mt_status(p_from text, p_to text) returns text language sql as
$$ select format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-MT'), p_from, p_to, 'professor') $$;
create function pg_temp.mt_state() returns text language sql as
$$ select format('select status::text from public.exams where id = %s', pg_temp.exam('T-MT')) $$;

select pg_temp.check_value('28a 새 PDF 자료의 형식 기본값', format('select source_type from public.materials where storage_path = %L', 'exams/t-mt/1.pdf'), 'pdf');
select pg_temp.check_error('28b 안 옮긴 쪽이 있으면 작성 중 → 점검 중 거부', pg_temp.mt_status('draft', 'checking'), 'materials_not_converted');
select pg_temp.check_value('28c 거부되면 상태도 기록도 그대로',
  format('select (select status::text from public.exams where id = %1$s) || '','' || (select count(*) from public.state_changes where exam_id = %1$s)', pg_temp.exam('T-MT')), 'draft,0');
select pg_temp.check_ok('28d 쪽 1은 빈 쪽, 쪽 2는 글자로 채우기',
  $q$update public.material_pages set body = case page_no when 1 then '' else '옮긴 글' end
     where body is null and material_id = (select id from public.materials where storage_path = 'exams/t-mt/1.pdf')$q$);
select pg_temp.check_value('28e 다 옮기면 작성 중 → 점검 중', pg_temp.mt_status('draft', 'checking'), 'true');
select pg_temp.check_value('28f 지금 상태가 아니면 예전처럼 false (거부가 아님)', pg_temp.mt_status('draft', 'checking'), 'false');

-- 점검 중에 쪽 없는 자료가 생긴 경우 (잠금 트리거는 점검 중 쓰기를 받는다)
insert into public.materials (exam_id, file_name, storage_path, source_type)
values (pg_temp.exam('T-MT'), '검사.md', 'exams/t-mt/2.md', 'md');
select pg_temp.check_error('28g 쪽이 0개인 자료가 있으면 점검 중 → 준비 완료 거부', pg_temp.mt_status('checking', 'ready'), 'materials_not_converted');
insert into public.material_pages (material_id, page_no)
select id, 1 from public.materials where storage_path = 'exams/t-mt/2.md';
select pg_temp.check_error('28h 안 옮긴 쪽이 있으면 점검 중 → 준비 완료 거부', pg_temp.mt_status('checking', 'ready'), 'materials_not_converted');
select pg_temp.check_value('28i 점검 중 → 작성 중은 자료와 상관없이 허용', pg_temp.mt_status('checking', 'draft'), 'true');
select pg_temp.check_ok('28j 절 글자 채우기',
  $q$update public.material_pages set body = '# 절 1' where material_id = (select id from public.materials where storage_path = 'exams/t-mt/2.md')$q$);
select pg_temp.check_value('28k 다 옮기면 작성 중 → 점검 중', pg_temp.mt_status('draft', 'checking'), 'true');
select pg_temp.check_value('28l 다 옮기면 점검 중 → 준비 완료', pg_temp.mt_status('checking', 'ready'), 'true');
select pg_temp.check_value('28m 상태', pg_temp.mt_state(), 'ready');
select pg_temp.check_error('28n 준비 완료 뒤 변환 임대 잡기 막힘',
  $q$update public.materials set convert_lease_until = now() + interval '5 min' where storage_path = 'exams/t-mt/1.pdf'$q$, 'exam content is locked');
select pg_temp.check_error('28o 준비 완료 뒤 쪽 글자 고치기 막힘',
  $q$update public.material_pages set body = '바꾼 글' where material_id = (select id from public.materials where storage_path = 'exams/t-mt/1.pdf')$q$, 'exam content is locked');

-- 칸 검사 (작성 중 시험 T-E1)
select pg_temp.check_error('28p 받지 않는 형식 (pptx)',
  format($q$insert into public.materials (exam_id, file_name, storage_path, source_type) values (%s, 'a.pptx', 'exams/t-e1/a.pptx', 'pptx')$q$, pg_temp.exam('T-E1')), 'materials_source_type_check');
select pg_temp.check_ok('28p2 주피터 노트북(ipynb)은 받는다',
  format($q$insert into public.materials (exam_id, file_name, storage_path, source_type) values (%s, 'a.ipynb', 'exams/t-e1/a.ipynb', 'ipynb')$q$, pg_temp.exam('T-E1')));
select pg_temp.check_error('28q 실패 이유 500자 넘음',
  format($q$insert into public.materials (exam_id, file_name, storage_path, convert_error) values (%s, 'a.pdf', 'exams/t-e1/a.pdf', repeat('가', 501))$q$, pg_temp.exam('T-E1')), 'materials_convert_error_check');

-- ============================================================
-- ㉙ 시험 삭제 (delete_exam): 응시 기록이 없는 자기 시험만, 딸린 줄을 모두 한 번에. 응시 기록이 있으면 거부
-- ============================================================
-- 교수 1의 시험 T-DEL: 문항·소문항·채점 기준·공통 질문, 자료와 쪽, 점검 결과, 작업 시간, 상태 변화, AI 호출,
-- 그리고 발급만 한 응시(시작 전)와 실명 대응표. 준비 완료로 넘겨 내용 잠금이 걸린 상태에서 지운다.
insert into public.exams (professor_id, title, duration_minutes, rulebook_version)
values ('11111111-1111-1111-1111-111111111111', 'T-DEL', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-DEL'), 1, '지울 제시문');
insert into public.subquestions (question_id, position, prompt, bundle, ai_question_limit)
select id, 1, '지울 소문항', 'B', 2 from public.questions where exam_id = pg_temp.exam('T-DEL');
insert into public.rubric_items (subquestion_id, position, name, description, points)
values (pg_temp.sub('T-DEL'), 1, '지울 기준', '설명', 3);
insert into public.followup_samples (subquestion_id, kind, body, is_common)
values (pg_temp.sub('T-DEL'), 'reason', '지울 공통 질문', true);
insert into public.materials (exam_id, file_name, storage_path, source_type)
values (pg_temp.exam('T-DEL'), '지울.md', 'exams/t-del/1.md', 'md');
insert into public.material_pages (material_id, page_no, body)
select id, 1, '# 지울 절' from public.materials where storage_path = 'exams/t-del/1.md';
insert into public.leak_check_runs (subquestion_id, run_no, bundle, prompt_snapshot, prompt_version)
values (pg_temp.sub('T-DEL'), 1, 'B', '지울 소문항', 'exam-ai-v1');
insert into public.leak_check_items (run_id, request, should_refuse, reply, was_refused, leaked)
select id, '지울 요청', true, '거절', true, false from public.leak_check_runs where subquestion_id = pg_temp.sub('T-DEL');
insert into public.work_sessions (exam_id, stage) values (pg_temp.exam('T-DEL'), 'setup');
insert into public.ai_calls (exam_id, purpose, model, prompt_version, latency_ms, ok)
values (pg_temp.exam('T-DEL'), 'leak_check', 'm', 'v', 1, true);
select pg_temp.check_value('준비: T-DEL draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-DEL'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_value('준비: T-DEL checking→ready', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-DEL'), 'checking', 'ready', 'professor'), 'true');
insert into public.attempts (exam_id, access_code, pseudonym) values (pg_temp.exam('T-DEL'), 'T-DEL-ISSUED', 'P-DEL-1');
insert into public.attempt_identities (attempt_id, exam_id, student_no, name)
values (pg_temp.att('T-DEL-ISSUED'), pg_temp.exam('T-DEL'), '20269999', '지울 학생');
insert into public.state_changes (attempt_id, to_status, actor) values (pg_temp.att('T-DEL-ISSUED'), 'issued', 'system');

-- 시험 번호와 응시 번호는 지우기 전에 받아 둔다
create temp table del_target as select pg_temp.exam('T-DEL') as exam_id, pg_temp.att('T-DEL-ISSUED') as attempt_id;
create function pg_temp.del(p_prof text default '11111111-1111-1111-1111-111111111111') returns text language sql as
$$ select format('select public.delete_exam(%s, %L)', (select exam_id from del_target), p_prof) $$;
-- T-DEL에 딸린 줄 수
create function pg_temp.del_left() returns text language sql as $$
  select ((select count(*) from public.exams where id = t.exam_id)
       + (select count(*) from public.questions where exam_id = t.exam_id)
       + (select count(*) from public.subquestions where prompt = '지울 소문항')
       + (select count(*) from public.rubric_items where name = '지울 기준')
       + (select count(*) from public.followup_samples where body = '지울 공통 질문')
       + (select count(*) from public.materials where exam_id = t.exam_id)
       + (select count(*) from public.material_pages where body = '# 지울 절')
       + (select count(*) from public.leak_check_runs where prompt_snapshot = '지울 소문항')
       + (select count(*) from public.leak_check_items where request = '지울 요청')
       + (select count(*) from public.work_sessions where exam_id = t.exam_id)
       + (select count(*) from public.ai_calls where exam_id = t.exam_id)
       + (select count(*) from public.state_changes where exam_id = t.exam_id or attempt_id = t.attempt_id)
       + (select count(*) from public.attempts where id = t.attempt_id)
       + (select count(*) from public.attempt_identities where attempt_id = t.attempt_id))::text
  from del_target t
$$;

-- 상태 변화: 작성 중→점검 중, 점검 중→준비 완료, 응시 발급 = 3
select pg_temp.check_value('29a 지우기 전 딸린 줄', 'select pg_temp.del_left()', '16', 'postgres');
select pg_temp.check_error('29b 교수(authenticated)는 직접 부를 수 없다', pg_temp.del(), 'permission denied',
  'authenticated', '11111111-1111-1111-1111-111111111111');
select pg_temp.check_error('29c 다른 교수의 시험', pg_temp.del('22222222-2222-2222-2222-222222222222'), 'delete_exam: exam .* not found');
select pg_temp.check_error('29d 없는 시험', format('select public.delete_exam(0, %L)', '11111111-1111-1111-1111-111111111111'), 'not found');
select pg_temp.check_error('29e 응시가 시작된 시험은 지우지 않는다 (T-E2)',
  format('select public.delete_exam(%s, %L)', pg_temp.exam('T-E2'), '11111111-1111-1111-1111-111111111111'), 'has attempt records');
select pg_temp.check_value('29f 거부되면 T-E2와 시작한 응시가 그대로',
  format('select (count(*) > 0)::text from public.attempts where exam_id = %s and started_at is not null', pg_temp.exam('T-E2')), 'true');
select pg_temp.check_ok('29g 응시 기록 없는 준비 완료 시험 지우기', pg_temp.del());
select pg_temp.check_value('29h 딸린 줄이 모두 지워짐', 'select pg_temp.del_left()', '0', 'postgres');
select pg_temp.check_error('29i 지운 뒤에도 쌓기만 하는 표는 그대로 막힘 (표시가 남지 않는다)',
  'delete from public.state_changes where id = (select min(id) from public.state_changes)', 'append-only');
select pg_temp.check_error('29j 지운 뒤에도 시험 줄 직접 지우기는 막힘', format('delete from public.exams where id = %s', pg_temp.exam('T-E1')), 'DELETE is not allowed');

-- ============================================================
-- ㉚ 응시 언어 (exam_languages): 시험이 내놓는 외국어는 영어·중국어의 부분집합, 응시를 연 뒤 잠금, 학생은 켠 외국어나 한국어만
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version)
values ('11111111-1111-1111-1111-111111111111', 'T-LANG', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-LANG'), 1, '언어 검사 제시문');
insert into public.subquestions (question_id, position, prompt, bundle, ai_question_limit)
select id, 1, '언어 검사 소문항', 'B', 2 from public.questions where exam_id = pg_temp.exam('T-LANG');

select pg_temp.check_value('30a 기본값은 영어·중국어 둘 다', format('select foreign_languages::text from public.exams where id = %s', pg_temp.exam('T-LANG')), '{en,zh}');
select pg_temp.check_error('30b 한국어는 넣지 않는다 (늘 내놓는다)',
  format($q$update public.exams set foreign_languages = '{ko}' where id = %s$q$, pg_temp.exam('T-LANG')), 'exams_foreign_languages_check');
select pg_temp.check_error('30c 모르는 언어',
  format($q$update public.exams set foreign_languages = '{fr}' where id = %s$q$, pg_temp.exam('T-LANG')), 'invalid input value for enum');
select pg_temp.check_ok('30d 작성 중에는 한국어만(빈 목록)으로 바꿈',
  format($q$update public.exams set foreign_languages = '{}' where id = %s$q$, pg_temp.exam('T-LANG')));
select pg_temp.check_value('준비: T-LANG draft→checking', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-LANG'), 'draft', 'checking', 'professor'), 'true');
select pg_temp.check_ok('30e 점검 중에도 바꿈',
  format($q$update public.exams set foreign_languages = '{zh}' where id = %s$q$, pg_temp.exam('T-LANG')));
select pg_temp.check_value('준비: T-LANG checking→ready', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-LANG'), 'checking', 'ready', 'professor'), 'true');
select pg_temp.check_ok('30f 준비 완료에서도 바꿈 (영어만)',
  format($q$update public.exams set foreign_languages = '{en}' where id = %s$q$, pg_temp.exam('T-LANG')));
select pg_temp.check_value('준비: T-LANG ready→open', format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-LANG'), 'ready', 'open', 'professor'), 'true');
select pg_temp.check_error('30g 응시를 연 뒤에는 못 바꿈',
  format($q$update public.exams set foreign_languages = '{en,zh}' where id = %s$q$, pg_temp.exam('T-LANG')), 'foreign_languages is fixed');
select pg_temp.check_ok('30h 연 뒤에도 같은 값을 다시 적는 것은 받음 (다른 칸만 고치는 update)',
  format($q$update public.exams set foreign_languages = '{en}' where id = %s$q$, pg_temp.exam('T-LANG')));

insert into public.attempts (exam_id, access_code, pseudonym, status) values
  (pg_temp.exam('T-LANG'), 'T-LANG-ZH-1', 'T-LANG-ZH-1', 'issued'),
  (pg_temp.exam('T-LANG'), 'T-LANG-EN-1', 'T-LANG-EN-1', 'issued'),
  (pg_temp.exam('T-LANG'), 'T-LANG-KO-1', 'T-LANG-KO-1', 'issued');
select pg_temp.check_error('30i 꺼 둔 외국어(중국어)는 못 고름',
  format('update public.attempts set language = %L where id = %s', 'zh', pg_temp.att('T-LANG-ZH-1')), 'language zh is not offered');
select pg_temp.check_value('30j 막히면 언어는 비어 있는 그대로', format('select coalesce(language::text, %L) from public.attempts where id = %s', 'null', pg_temp.att('T-LANG-ZH-1')), 'null');
select pg_temp.check_ok('30k 켠 외국어(영어)는 고름',
  format('update public.attempts set language = %L where id = %s', 'en', pg_temp.att('T-LANG-EN-1')));
select pg_temp.check_ok('30l 한국어는 늘 고름',
  format('update public.attempts set language = %L where id = %s', 'ko', pg_temp.att('T-LANG-KO-1')));

-- ============================================================
-- ㉛ 시험 상태 되돌리기 (exam_status_back): 한 칸씩, 응시 줄이 없을 때만 준비 완료 이하로,
--    준비 완료 → 점검 중이면 문항 번역·대응표를 지움, 응시 줄이 생기면 막힘, 점수가 없으면 채점 중 → 응시 중
-- ============================================================
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-BACK', 60, 'v1');
insert into public.questions (exam_id, position, passage) values (pg_temp.exam('T-BACK'), 1, '되돌리기 제시문');
insert into public.subquestions (question_id, position, prompt, bundle, ai_question_limit)
select q.id, 1, '되돌리기 소문항', 'B', 2 from public.questions q where q.exam_id = pg_temp.exam('T-BACK');
create function pg_temp.back(p_from text, p_to text) returns text language sql as
$$ select format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-BACK'), p_from, p_to, 'professor') $$;
create function pg_temp.back_translations() returns text language sql as
$$ select format($q$select (select count(*) from public.content_translations t join public.questions q on q.id = t.question_id where q.exam_id = %1$s)
                        + (select count(*) from public.content_translations where subquestion_id = %2$s)
                        + (select count(*) from public.exam_glossaries where exam_id = %1$s) || ''$q$,
                 pg_temp.exam('T-BACK'), pg_temp.sub('T-BACK')) $$;

select pg_temp.check_value('준비: BACK draft→checking', pg_temp.back('draft', 'checking'), 'true');
select pg_temp.check_value('준비: BACK checking→ready', pg_temp.back('checking', 'ready'), 'true');
insert into public.content_translations (question_id, part, language, body)
select q.id, 'passage', 'en', 'passage' from public.questions q where q.exam_id = pg_temp.exam('T-BACK');
insert into public.content_translations (subquestion_id, part, language, body) values (pg_temp.sub('T-BACK'), 'prompt', 'en', 'prompt');
select pg_temp.check_ok('준비: BACK 대응표', pg_temp.gl_insert('T-BACK'));
select pg_temp.check_value('31a 준비 완료에서 만든 번역 2줄 + 대응표 1줄', pg_temp.back_translations(), '3');
select pg_temp.check_value('31b 준비 완료 → 점검 중', pg_temp.back('ready', 'checking'), 'true');
select pg_temp.check_value('31c 번역·대응표가 지워짐', pg_temp.back_translations(), '0');
select pg_temp.check_value('31d 상태 변화 기록이 남음',
  format($q$select count(*)::text from public.state_changes where exam_id = %s and from_status = 'ready' and to_status = 'checking'$q$, pg_temp.exam('T-BACK')), '1');
select pg_temp.check_value('준비: BACK 다시 checking→ready', pg_temp.back('checking', 'ready'), 'true');
select pg_temp.check_value('준비: BACK ready→open', pg_temp.back('ready', 'open'), 'true');
select pg_temp.check_value('31e 응시 줄이 없으면 응시 중 → 준비 완료', pg_temp.back('open', 'ready'), 'true');
select pg_temp.check_value('준비: BACK 다시 ready→open', pg_temp.back('ready', 'open'), 'true');
select pg_temp.check_value('준비: BACK open→grading', pg_temp.back('open', 'grading'), 'true');
select pg_temp.check_value('31f 점수가 없으면 채점 중 → 응시 중', pg_temp.back('grading', 'open'), 'true');
select pg_temp.check_value('31g 학생이 들어옴',
  format($q$select (public.create_attempt(%s, 'BACK-1', '20269901', '되돌리기')is not null)::text$q$, pg_temp.exam('T-BACK')), 'true');
select pg_temp.check_error('31h 응시 줄이 생기면 응시 중 → 준비 완료 막힘', pg_temp.back('open', 'ready'), 'exam has attempts');
select pg_temp.check_value('31i 막힌 뒤 상태는 응시 중 그대로',
  format('select status::text from public.exams where id = %s', pg_temp.exam('T-BACK')), 'open');

-- 답안지를 열기만 해도(채점 기록) 하이라이트 배정이 영영 막히므로 응시 중으로 못 되돌린다
insert into public.exams (professor_id, title, duration_minutes, rulebook_version) values
  ('11111111-1111-1111-1111-111111111111', 'T-BACK2', 60, 'v1');
select public.change_exam_status(pg_temp.exam('T-BACK2'), 'draft', 'checking', 'professor');
select public.change_exam_status(pg_temp.exam('T-BACK2'), 'checking', 'ready', 'professor');
select public.change_exam_status(pg_temp.exam('T-BACK2'), 'ready', 'open', 'professor');
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at)
values (pg_temp.exam('T-BACK2'), 'T-BACK2-DONE', 'T-BACK2-DONE', 'ko', 'completed', now() - interval '70 min');
select public.change_exam_status(pg_temp.exam('T-BACK2'), 'open', 'grading', 'professor');
insert into public.work_sessions (attempt_id, stage) values (pg_temp.att('T-BACK2-DONE'), 'grading');
select pg_temp.check_error('31j 답안지를 연 채점 기록이 있으면 채점 중 → 응시 중 막힘',
  format('select public.change_exam_status(%s, %L, %L, %L)', pg_temp.exam('T-BACK2'), 'grading', 'open', 'professor'), 'grading has started');

-- ============================================================
-- 끝
-- ============================================================
do $$
begin
  raise notice 'ALL PASSED (%)', (select count(*) from results);
end;
$$;
