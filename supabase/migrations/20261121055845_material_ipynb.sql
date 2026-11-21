-- 강의자료에 주피터 노트북(.ipynb) 받기. 01_기획/FRD.md 4절 "근거 자료 올리기".
--   * source_type check를 넓힌다: pdf·md·html → pdf·md·html·ipynb.
--   * ipynb는 등록할 때 서버가 마크다운으로 바꾸고(notebook-markdown, AI 없음) md처럼 절로 나눠 material_pages에 넣는다.
--     converted_by는 'notebook-md-v1+heading-split-v1'. 인용 단위는 절(md·html과 같다).
--   * Storage 버킷(materials)에는 MIME 제한이 없어 바꿀 것이 없다.
alter table public.materials drop constraint materials_source_type_check;
alter table public.materials
  add constraint materials_source_type_check check (source_type in ('pdf', 'md', 'html', 'ipynb'));

comment on column public.materials.converted_by is '실제로 답한 모델 / 지시문 버전. 묶음마다 다르면 mixed. md·html은 heading-split-v1, ipynb는 notebook-md-v1+heading-split-v1';
