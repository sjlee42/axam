-- 강의자료를 글자로 바꿔 읽기 (02_구현/약속_강의자료글자.md 1절, 영향분석_강의자료글자.md 1-1·3절).
-- 받는 형식은 pdf·md·html. 원본은 Storage에 그대로 두고, 쪽(PDF)·절(md·html)마다 글자를 material_pages.body에 넣는다.
--
-- 1) materials에 칸 넷 (add column … default로만. 기존 줄을 update하지 않는다. 준비 완료 뒤 시험은 잠금 트리거가 막는다)
--    * source_type: 원본 형식. 예전 줄(개발 시험 1~12, 버리기로 함)은 기본값 'pdf'를 받는다.
--    * convert_error: 마지막 변환 실패 이유(500자 이내). 성공하면 서버가 null로 되돌린다.
--    * converted_by: 실제로 답한 모델 / 지시문 버전. 묶음마다 다르면 'mixed'. md·html은 'heading-split-v1'.
--    * convert_lease_until: 변환 임대. 서버가 조건부 UPDATE(null이거나 지난 시각일 때만)로 잡는다. 탭 두 개의 중복 호출만 막는다.
--    변환 상태 칸은 두지 않는다. "다 옮겼나"는 쪽 글자로 정해진다 (같은 사실을 두 군데에 적지 않는다).
--
-- 2) material_pages.body의 뜻을 못 박는다: null = 아직 안 옮김, '' = 빈 쪽.
--    PDF는 등록 때 쪽마다 body null로 줄을 만들고 변환이 채운다. page_no는 원본 PDF의 쪽 번호.
--    md·html은 등록 때 절 1..n을 body와 함께 넣는다.
--
-- 3) change_exam_status: 작성 중 → 점검 중, 점검 중 → 준비 완료에서 그 시험 자료 중
--    body가 null인 쪽이 있거나 쪽이 0개인 자료가 있으면 막는다 ('materials_not_converted').
--    칸이 아니라 쪽 글자를 본다. 상태가 실제로 바뀐 뒤에 보므로, 지금 상태가 p_from이 아니면 예전처럼 false다.
--    두 군데에서 보는 이유: 점검 중에도 잠금 트리거는 쪽 쓰기를 받는다. [선택 완료]와 새 자료 올리기가 겹쳐
--    글자 없는 쪽이 점검 중에 남아도 준비 완료(그 뒤로는 잠김)로는 못 넘어간다.
--    자료가 없는 시험은 통과한다 (자료 없음은 앱의 no_materials가 막는다).
--
-- 4) ai_calls 용도에 'material_convert' (claude.ts의 AiPurpose와 같은 낱말).

-- ============================================================
-- 1. materials 칸
-- ============================================================
alter table public.materials
  add column source_type text not null default 'pdf' check (source_type in ('pdf', 'md', 'html')),
  add column convert_error text check (char_length(convert_error) <= 500),
  add column converted_by text,
  add column convert_lease_until timestamptz;

comment on table public.materials is
  '강의자료 파일 하나 (pdf·md·html). 원본은 Storage materials 버킷. 글자는 material_pages.body';
comment on column public.materials.convert_error is '마지막 변환 실패 이유 (500자 이내). 성공하면 null';
comment on column public.materials.converted_by is '실제로 답한 모델 / 지시문 버전. 묶음마다 다르면 mixed. md·html은 heading-split-v1';
comment on column public.materials.convert_lease_until is '변환 임대. null이거나 지난 시각일 때만 조건부 UPDATE로 잡는다';

-- ============================================================
-- 2. material_pages.body의 뜻
-- ============================================================
comment on column public.material_pages.body is
  '그 쪽(PDF)·절(md·html)의 글자. null = 아직 안 옮김, 빈 글 = 빈 쪽. PDF의 page_no는 원본 쪽 번호';

-- ============================================================
-- 3. 상태 바꾸기: 자료를 다 옮겼는지 본다
-- ============================================================
create or replace function public.change_exam_status(
  p_exam_id bigint,
  p_from public.exam_status,
  p_to public.exam_status,
  p_actor text
) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.exams
     set status = p_to
   where id = p_exam_id and status = p_from;
  if not found then
    return false;
  end if;

  if (p_from, p_to) in (('draft'::public.exam_status, 'checking'::public.exam_status),
                        ('checking'::public.exam_status, 'ready'::public.exam_status))
     and exists (
       select 1
         from public.materials as m
        where m.exam_id = p_exam_id
          and (not exists (select 1 from public.material_pages as p where p.material_id = m.id)
               or exists (select 1 from public.material_pages as p where p.material_id = m.id and p.body is null))
     ) then
    raise exception 'materials_not_converted: exam % has material pages without text', p_exam_id;
  end if;

  insert into public.state_changes (exam_id, from_status, to_status, actor)
  values (p_exam_id, p_from::text, p_to::text, p_actor);
  return true;
end;
$$;

-- create or replace는 권한을 그대로 둔다. 그래도 한 번 더 못 박는다 (실행은 서버 열쇠만, init_schema 9절).
revoke execute on function public.change_exam_status(bigint, public.exam_status, public.exam_status, text) from public, anon, authenticated;
grant execute on function public.change_exam_status(bigint, public.exam_status, public.exam_status, text) to service_role;

-- ============================================================
-- 4. AI 호출 용도: 강의자료 변환
-- ============================================================
alter table public.ai_calls drop constraint ai_calls_purpose_check;
alter table public.ai_calls add constraint ai_calls_purpose_check check (purpose in (
  'exam_ai', 'leak_check', 'rubric_split', 'followup_question', 'followup_verdict', 'highlight', 'translation',
  'test', 'compare', 'material_convert'
));
