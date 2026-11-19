#!/bin/zsh
# 시험 AI 질문 횟수의 동시성 검사 (구현순서 B-4, 데이터구조 "질문 횟수 넘기기").
# 남은 1회에서 탭 두 개가 동시에 물으면, 서버의 "미리 세기"는 둘 다 통과한다. DB가 답안 칸을 잠가 하나만 받아야 한다.
# db_rules.sql은 연결 하나로 돌아 동시 요청을 만들 수 없어 따로 둔다. db_rules.sql을 돌린 같은 임시 DB에서 돌린다 (시험 T-E2를 쓴다).
#
# 실행: db_rules.sql 실행 방법대로 임시 DB를 띄우고 db_rules.sql까지 돌린 뒤 (같은 셸에서)
#   zsh supabase/tests/ai_limit_concurrency.sh 55432
# 원격 DB에는 절대 돌리지 않는다.
set -eu
PORT=${1:?port}
B=${PG_BIN:-/opt/homebrew/opt/postgresql@16/bin}
p() { $B/psql -h 127.0.0.1 -p $PORT -U postgres -q -X -v ON_ERROR_STOP=1 "$@"; }
OUT=$(mktemp -d)

# 준비: 응시 중인 응시 하나, 그 소문항(질문 2회)에 답을 받은 질문 1회 → 남은 1회
p <<'SQL'
insert into public.attempts (exam_id, access_code, pseudonym, language, status, started_at)
select id, 'T-CONC-001', 'T-CONC-001', 'ko', 'in_progress', now() from public.exams where title = 'T-E2';
insert into public.answers (attempt_id, subquestion_id)
select a.id, s.id from public.attempts a
join public.questions q on q.exam_id = a.exam_id join public.subquestions s on s.question_id = q.id
where a.access_code = 'T-CONC-001';
insert into public.ai_turns (answer_id, question, outcome, reply)
select w.id, '먼저 한 질문', 'answered', '답' from public.answers w join public.attempts a on a.id = w.attempt_id
where a.access_code = 'T-CONC-001';
SQL

# 두 연결이 동시에 마지막 1회를 쓴다. 각자 넣은 뒤 1초 쥐고 있다가 끝낸다 (먼저 잡은 쪽이 끝날 때까지 다른 쪽이 기다려야 한다).
ask() {
  p >"$OUT/$1.out" 2>&1 <<SQL || true
set role service_role;
begin;
insert into public.ai_turns (answer_id, question, outcome, reply)
select w.id, '동시 질문 $1', 'answered', '답' from public.answers w join public.attempts a on a.id = w.attempt_id
where a.access_code = 'T-CONC-001';
select pg_sleep(1);
commit;
SQL
}
ask A & ask B & wait

ok=0; blocked=0
for t in A B; do
  if grep -q "ai question limit reached" "$OUT/$t.out"; then blocked=$((blocked + 1))
  elif grep -q "ERROR" "$OUT/$t.out"; then echo "FAIL [$t] 다른 이유로 막힘:"; cat "$OUT/$t.out"; exit 1
  else ok=$((ok + 1)); fi
done
count=$(p -tA -c "select count(*) from public.ai_turns t join public.answers w on w.id = t.answer_id
  join public.attempts a on a.id = w.attempt_id where a.access_code = 'T-CONC-001' and t.outcome = 'answered'")
rm -rf "$OUT"

if [[ $ok == 1 && $blocked == 1 && $count == 2 ]]; then
  echo "PASS 남은 1회에 동시 질문 2개: 하나만 받고 하나는 막힘 (답을 받은 질문 ${count}회 = 횟수)"
else
  echo "FAIL 받음 ${ok}, 막힘 ${blocked}, 답을 받은 질문 ${count}회 (기대 1, 1, 2)"; exit 1
fi
