-- 개념어 대응표 (FRD 10절 "번역 확인"·"교수 쪽", 데이터구조 남은 결정 4, 03_검증/번역_지시문_메모.md 5절 1·3).
--
-- 정한 것
--   * 누가: AI가 [번역 만들기](준비 완료) 때 그 시험의 근거 자료에서 한 번 뽑는다 (translation-core). 사람은 설정 화면에서 읽어 본다.
--   * 시험마다 표 하나, 한 번 뽑은 것을 계속 쓴다. 뽑을 때마다 줄 수가 달라지므로, 다시 뽑으면 학생이 본 대응과 교수가 읽는 번역이 어긋난다.
--   * 줄을 따로 두지 않고 jsonb 한 칸에 담는다: 넣기가 한 번이라 반만 들어간 표가 없고, 줄이 0개인 표(근거 자료 없음)와
--     아직 뽑지 않은 시험이 행이 있느냐로 갈린다. 줄 하나씩 찾는 쓰임은 없다 (번역 지시문에 표 전체를 넣는다).
--   * 문항 번역처럼 준비 완료까지만 넣고 고칠 수 있고, 응시가 열리면 잠근다 (lock_exam_content('ready')).
--
-- 답안 번역이 돌려주는 "이 답안에서 대응표 용어로 옮긴 말"(translateSentences의 terms)은 translation_terms에 쌓는다.
-- 학생 번역 확인 화면의 "핵심 개념어 대응표"와 교수 답안지 번역문 옆에 보인다.

-- terms: [{"ko": "수단성", "koVariants": [], "en": "instrumentality", "zh": "工具性", "enFromMaterial": true, "page": 12}, …]
create table public.exam_glossaries (
  exam_id bigint primary key references public.exams (id),
  prompt_version text not null,
  terms jsonb not null check (jsonb_typeof(terms) = 'array'),
  created_at timestamptz not null default now()
);
alter table public.exam_glossaries enable row level security;

create trigger exam_glossaries_lock
  before insert or update or delete on public.exam_glossaries
  for each row execute function private.lock_exam_content('ready');

-- 답안 칸(답안 문장 또는 확인 답변 문장)마다 학생이 쓴 말 ↔ 한국어 용어. 쌓기만 한다. 같은 짝은 한 번.
create table public.translation_terms (
  id bigint generated always as identity primary key,
  answer_id bigint not null references public.answers (id),
  is_followup boolean not null,
  source text not null check (btrim(source) <> ''),
  ko text not null check (btrim(ko) <> ''),
  created_at timestamptz not null default now(),
  unique (answer_id, is_followup, source, ko)
);
alter table public.translation_terms enable row level security;

create trigger translation_terms_append_only
  before update or delete on public.translation_terms
  for each row execute function private.append_only();

grant select, insert, update, delete on table public.exam_glossaries, public.translation_terms to service_role;
grant select on table public.exam_glossaries, public.translation_terms to authenticated;

create policy exam_glossaries_select_own on public.exam_glossaries
  for select to authenticated
  using (exam_id in (select id from public.exams));

create policy translation_terms_select_own on public.translation_terms
  for select to authenticated
  using (answer_id in (select id from public.answers));
