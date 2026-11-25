-- 창 벗어남 기록 (11.25, 2번 지시서 2절). 응시 중·확인 질문 중에 학생이 다른 탭·앱으로 나간 시각과 돌아온 시각.
-- 기준: 앱 src/lib/student/away-core.ts, src/app/exam/use-away-log.ts
--
-- 더하기만 한다. 판정이 아니라 기록이다 (교수 답안지의 요약·작성 과정에 보인다, 점수에 넣지 않는다).
-- 줄 하나가 사건 하나다 (나감 leave / 돌아옴 return). 짝은 읽을 때 맞춘다: 줄을 고치지 않으므로 append-only로 둔다.
-- 시각은 서버 시각(created_at)이다. 학생 기기의 시계를 믿지 않는다.
-- 학생 하나가 기록을 수천 개 보내지 못하게 응시마다 500줄까지만 받는다 (넘으면 거부, 응시는 막지 않는다).
-- 권한: 서버(service_role)가 쓰고 읽는다. 교수(authenticated)는 자기 시험 응시의 줄만 읽는다. 학생 브라우저는 직접 닿지 않는다.

create table public.away_events (
  id bigint generated always as identity primary key,
  attempt_id bigint not null references public.attempts (id),
  kind text not null check (kind in ('leave', 'return')),
  stage text not null check (stage in ('in_progress', 'followup')), -- 그때 응시 단계
  subquestion_id bigint references public.subquestions (id), -- 응시 중에 쓰던 소문항 (모르면 null)
  followup_round smallint check (followup_round between 1 and 3), -- 확인 질문 중이면 그 회차
  created_at timestamptz not null default now()
);
alter table public.away_events enable row level security;
create index away_events_attempt_id_idx on public.away_events (attempt_id, id);
create index away_events_subquestion_id_idx on public.away_events (subquestion_id);

create trigger away_events_append_only
  before update or delete on public.away_events
  for each row execute function private.append_only();

-- 받는 조건: 응시가 그 단계(in_progress·followup)에 있고, 소문항은 그 응시의 시험 것이고, 응시마다 500줄 안.
create function private.check_away_event() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
  v_exam_id bigint;
begin
  select a.status, a.exam_id into v_status, v_exam_id from public.attempts as a where a.id = new.attempt_id;
  if v_status is null or v_status::text <> new.stage then
    raise exception 'wrong stage: away event for attempt % in stage % (attempt is %)', new.attempt_id, new.stage, v_status;
  end if;
  if new.subquestion_id is not null and not exists (
    select 1 from public.subquestions as s join public.questions as q on q.id = s.question_id
    where s.id = new.subquestion_id and q.exam_id = v_exam_id
  ) then
    raise exception 'invalid input: subquestion % is not in exam %', new.subquestion_id, v_exam_id;
  end if;
  if (select count(*) from public.away_events as e where e.attempt_id = new.attempt_id) >= 500 then
    raise exception 'away event limit: attempt % already has 500 events', new.attempt_id;
  end if;
  return new;
end;
$$;

create trigger away_events_check
  before insert on public.away_events
  for each row execute function private.check_away_event();

grant select, insert on table public.away_events to service_role;
grant select on table public.away_events to authenticated;

create policy away_events_select_own on public.away_events
  for select to authenticated
  using (attempt_id in (select id from public.attempts));
