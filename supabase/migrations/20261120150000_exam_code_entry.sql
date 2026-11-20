-- 학생 입장을 학번·이름·시험ID로 바꾼다. 명단을 미리 넣거나 응시 코드를 나눠 주지 않는다.
-- 기준: 01_기획/FRD.md 6절 "입장"·11절 "개인정보", 01_기획/데이터구조.md "서버 코드가 꼭 지킬 규칙" 6·7
--
-- 1) exams.exam_code (시험ID): 교수가 시험을 만들 때 정한다. 글자·숫자·'-' 4~20자. 대소문자를 가리지 않고 겹치지 않는다.
--    이미 있는 시험과 SQL로 넣는 개발용 시험은 기본값(난수 12자)을 받는다. 앱은 늘 교수가 정한 값을 넣는다.
--    작성 중·점검 중에만 바꿀 수 있다 (준비 완료부터는 학생에게 알려 준 값이다).
-- 2) attempts.access_code: 나눠 줄 코드가 없어졌다. 비워 둘 수 있게만 한다 (이미 있는 값과 unique는 그대로).
-- 3) attempt_identities.exam_id: "한 시험에 같은 학번의 응시는 하나"를 DB가 막는다 (exam_id, student_no unique).
--    exam_id는 그 응시 줄의 시험과 같아야 한다 (attempts (id, exam_id)를 가리키는 외래 키).
-- 4) create_attempt: 처음 들어온 학생의 응시 줄과 실명 대응표 줄을 한 번에 넣는다 (대응표 없는 응시가 남지 않게).
--    시험 줄을 잠가(for share) [응시 닫기]와 줄을 세운다. 응시 중이 아니면 넣지 않고 null을 돌려준다.
--    같은 학번이 동시에 들어오면 둘째는 unique에 걸려 통째로 취소된다. 서버가 다시 읽어 이어 하기로 간다.
-- 5) issue_access_codes를 지운다. 발급 화면이 없어졌고, exam_id를 넣지 않으므로 이제는 실패한다.

alter table public.exams
  add column exam_code text not null
    default ('X' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 11)))
    check (exam_code ~ '^[A-Za-z0-9-]{4,20}$');
create unique index exams_exam_code_key on public.exams (lower(exam_code));

create function private.guard_exam_code() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.exam_code is distinct from old.exam_code and old.status not in ('draft', 'checking') then
    raise exception 'exams: exam_code is fixed after status %', old.status;
  end if;
  return new;
end;
$$;

create trigger exams_guard_exam_code
  before update of exam_code on public.exams
  for each row execute function private.guard_exam_code();

alter table public.attempts alter column access_code drop not null;

alter table public.attempts add constraint attempts_id_exam_id_key unique (id, exam_id);
alter table public.attempt_identities add column exam_id bigint;
update public.attempt_identities as i set exam_id = a.exam_id from public.attempts as a where a.id = i.attempt_id;
alter table public.attempt_identities
  alter column exam_id set not null,
  add constraint attempt_identities_attempt_exam_fkey foreign key (attempt_id, exam_id) references public.attempts (id, exam_id),
  add constraint attempt_identities_exam_student_key unique (exam_id, student_no);

create function public.create_attempt(p_exam_id bigint, p_pseudonym text, p_student_no text, p_name text) returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_status public.exam_status;
  v_attempt_id bigint;
begin
  select e.status into v_status from public.exams as e where e.id = p_exam_id for share;
  if v_status is distinct from 'open' then
    return null;
  end if;
  insert into public.attempts (exam_id, pseudonym)
  values (p_exam_id, p_pseudonym)
  returning id into v_attempt_id;
  insert into public.attempt_identities (attempt_id, exam_id, student_no, name)
  values (v_attempt_id, p_exam_id, p_student_no, p_name);
  return v_attempt_id;
end;
$$;

revoke execute on function public.create_attempt(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.create_attempt(bigint, text, text, text) to service_role;

drop function public.issue_access_codes(bigint, jsonb);
