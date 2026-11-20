-- 시간 연장 줄을 DB에서도 막는다 (03_검증/모의응시_볼목록.md "시간 연장 (B-8)" 7번).
-- 기준: src/lib/professor/extension-core.ts (앱이 먼저 같은 확인을 한다. 이 트리거는 확인과 넣기 사이의 틈만 막는다)
--
--   * 응시 줄을 잠가(for no key update) 제출(상태 함수의 update)·다른 연장 넣기와 차례로 세운다.
--   * 아직 제출하지 않은 응시(발급·입장·응시 중)만 받는다: 확인 뒤 학생이 제출해도 연장 줄이 남지 않는다.
--   * 넣은 뒤 그 응시의 연장 합이 0 이상일 때만 받는다: 음수 연장이 동시에 들어와도 합이 음수가 되지 않는다.
--   * 거절은 전용 SQLSTATE 'AX001'로 낸다. 서버는 이 코드를 보고 다시 확인해 기존 실패 이유로 알린다 (문구는 바뀔 수 있어 코드로 가린다).

create function private.check_time_extension() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
  v_total bigint;
begin
  select a.status into v_status
    from public.attempts as a
   where a.id = new.attempt_id
     for no key update;
  if v_status is null or v_status not in ('issued', 'entered', 'in_progress') then
    raise exception 'time extension refused: attempt % is %', new.attempt_id, v_status
      using errcode = 'AX001';
  end if;

  select coalesce(sum(x.seconds), 0) into v_total
    from public.time_extensions as x
   where x.attempt_id = new.attempt_id;
  if v_total + new.seconds < 0 then
    raise exception 'time extension refused: total would be negative (attempt %, total %, adding %)',
      new.attempt_id, v_total, new.seconds
      using errcode = 'AX001';
  end if;

  return new;
end;
$$;

create trigger time_extensions_check
before insert on public.time_extensions
for each row execute function private.check_time_extension();
