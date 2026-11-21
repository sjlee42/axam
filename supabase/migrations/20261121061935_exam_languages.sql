-- 시험이 내놓는 응시 외국어 (11.21). 영어 학생만 있는 시험처럼 필요한 외국어만 내놓는다.
-- 기준: 01_기획/FRD.md 6절 "응시 언어 선택"·10절 "교수 쪽", 앱 src/lib/professor/exam-languages-core.ts
--
-- 1) exams.foreign_languages: 한국어 말고 내놓는 응시 언어 (영어·중국어의 부분집합, 비어 있으면 한국어만 응시).
--    이미 있는 시험이 지금처럼 동작하게 기본값은 두 언어 다.
--    응시 열기 전(작성 중·점검 중·준비 완료)에만 바꿀 수 있다. 응시가 열리면 학생의 응시 언어가 정해지므로 잠근다.
-- 2) attempts.language: 학생이 고른 외국어가 그 시험에서 켜져 있어야 한다 (서버도 확인한다, student/exam-core).
--    한국어는 늘 된다. guard_attempt(한 번 적으면 고정)와 따로 둔다.

alter table public.exams
  add column foreign_languages public.exam_language[] not null default '{en,zh}'
    check (foreign_languages <@ '{en,zh}'::public.exam_language[]);

create function private.guard_exam_languages() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.foreign_languages is distinct from old.foreign_languages and old.status not in ('draft', 'checking', 'ready') then
    raise exception 'exams: foreign_languages is fixed after status %', old.status;
  end if;
  return new;
end;
$$;

create trigger exams_guard_foreign_languages
  before update of foreign_languages on public.exams
  for each row execute function private.guard_exam_languages();

create function private.check_attempt_language() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_offered public.exam_language[];
begin
  if new.language is null or new.language = 'ko' or new.language is not distinct from old.language then
    return new;
  end if;
  select e.foreign_languages into v_offered from public.exams as e where e.id = new.exam_id;
  if not (new.language = any (v_offered)) then
    raise exception 'attempts: language % is not offered by this exam', new.language;
  end if;
  return new;
end;
$$;

create trigger attempts_check_language
  before update of language on public.attempts
  for each row execute function private.check_attempt_language();
