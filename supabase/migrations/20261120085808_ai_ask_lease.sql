-- 시험 AI 질문을 답안 칸마다 하나씩만 돌리고, 거절·장애를 포함한 대화 수에 상한을 둔다
-- (03_검증/보안점검/2026-11-20_모의응시전_점검.md 1번). 기준: src/lib/student/ask-core.ts, src/lib/rules.ts
--
-- 왜 따로 표인가
--   * 서버리스라 메모리로는 동시 요청을 막을 수 없어 DB에 "진행 중" 표시(임대)를 둔다.
--   * answers는 쌓기만 하는 표(append_only 트리거)라 칸을 고칠 수 없고, attempts 줄은 guard_attempt가 지킨다.
--     임대는 잡았다 놓는 값이라 답안 칸(answer_id)마다 한 줄인 작은 표에 둔다. 학생 화면은 읽지 않는다(정책 없음, 서버 열쇠만).
--   * 칸 단위인 까닭: 질문 횟수와 앞선 대화가 칸 단위이고, 답 받은 질문 트리거도 같은 칸 줄을 잠근다.
--
-- begin_ai_ask (Claude를 부르기 전에 서버가 부른다)
--   * 답안 칸 줄을 잠가(for no key update) 같은 칸의 begin을 차례로 세운다. 그래서 아래 확인과 넣기 사이에 틈이 없다.
--   * 같은 칸에 아직 끝나지 않은 임대가 있으면 거절한다: SQLSTATE 'AX002'.
--   * 그 칸의 대화 줄(ai_turns, 거절·장애 포함)이 p_max_turns 이상이면 거절한다: SQLSTATE 'AX003'.
--   * 아니면 p_lease_seconds 동안의 임대를 적고 새 토큰을 돌려준다. 서버는 끝나면(성공·실패 모두) 그 토큰의 줄을 지운다.
--     놓지 못하고 함수가 죽어도 시간이 지나면 다음 begin이 덮어쓴다. 서버는 /exam/ask의 maxDuration과 같은 60초를 넘긴다.
--   * 상한·임대 시간은 앱 상수(rules.ts)를 인자로 받는다. 새 설정 칸은 두지 않는다.

create table public.ai_ask_leases (
  answer_id bigint primary key references public.answers (id),
  token uuid not null,
  busy_until timestamptz not null
);
alter table public.ai_ask_leases enable row level security;

create function public.begin_ai_ask(p_answer_id bigint, p_max_turns integer, p_lease_seconds integer) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_token uuid := gen_random_uuid();
begin
  if p_max_turns is null or p_max_turns < 1 or p_lease_seconds is null or p_lease_seconds < 1 then
    raise exception 'begin_ai_ask: bad arguments (max_turns %, lease_seconds %)', p_max_turns, p_lease_seconds;
  end if;

  perform 1 from public.answers as w where w.id = p_answer_id for no key update;
  if not found then
    raise exception 'begin_ai_ask: answer % not found', p_answer_id;
  end if;

  if exists (select 1 from public.ai_ask_leases as l where l.answer_id = p_answer_id and l.busy_until > now()) then
    raise exception 'ai ask busy (answer %)', p_answer_id using errcode = 'AX002';
  end if;

  if (select count(*) from public.ai_turns as t where t.answer_id = p_answer_id) >= p_max_turns then
    raise exception 'ai turn limit reached (answer %, limit %)', p_answer_id, p_max_turns using errcode = 'AX003';
  end if;

  insert into public.ai_ask_leases (answer_id, token, busy_until)
  values (p_answer_id, v_token, now() + make_interval(secs => p_lease_seconds))
  on conflict (answer_id) do update set token = excluded.token, busy_until = excluded.busy_until;

  return v_token;
end;
$$;

revoke execute on function public.begin_ai_ask(bigint, integer, integer) from public, anon, authenticated;
grant execute on function public.begin_ai_ask(bigint, integer, integer) to service_role;
