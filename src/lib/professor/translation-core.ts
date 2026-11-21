// 문항 번역 만들기 (FRD 5절 "최종 완료"·10절). next/*·server-only에 기대지 않는다. DB는 ContentRepo, AI는 deps로 받는다.
//
// - 준비 완료(ready)에서만 만든다. 그 전에는 문항이 바뀔 수 있고, 응시가 열리면 DB가 번역을 잠근다(content_translations_lock).
//   [응시 열기]는 영어·중국어 번역이 다 있어야 된다(status-core blockersFor "open").
// - 옮길 것: 제시문(문항마다), 소문항 질문, 범위 안내(묶음마다 한 번 옮겨 그 묶음의 소문항 줄마다 같은 글), 공통 확인 질문.
// - 언어마다 한 시험의 항목 전부를 한 번에 옮긴다 (같은 낱말이 항목마다 다르게 옮겨지지 않게). 영어·중국어는 동시에.
// - 옮길 언어(languages)는 시험이 내놓는 외국어(exams.foreign_languages, exam-languages-core) 안에서만. 그 언어만 옮긴다.
//   대응표는 고른 언어와 상관없이 없을 때 한 번 만든다.
// - 이미 있는 번역은 덮어쓰지 않는다. 빠진 것이 있는 언어만 다시 옮기고, 빠진 줄만 넣는다 (멈췄다 다시 눌러도 된다).
// - 개념어 대응표: 시험에 아직 없으면 먼저 근거 자료에서 한 번 뽑아 저장하고(exam_glossaries), 문항 번역에 넘긴다.
//   한 번 뽑은 표를 계속 쓴다 (답안 번역·역번역·메모 번역도 같은 표, translation/attempt-repo). 뽑기에 실패하면 문항 번역도 하지 않는다:
//   표 없이 옮긴 문항과 표로 옮긴 답안이 어긋나지 않게. 근거 자료가 없는 시험은 부르지 않고 빈 표를 저장한다.
//   뽑기는 30초를 넘으므로 긴 시간 제한으로 부른다 (rules.ts GLOSSARY_TIMEOUT_MS, 부르는 쪽 write/translation.ts). 다시 부르지 않는다 (서버 액션 300초 안).
import type { AiCallScope } from "../ai/claude";
import type { GlossaryInput, GlossaryResult, GlossaryRow } from "../exam-ai/translate-glossary";
import type { MaterialDoc } from "../exam-ai/judge";
import { composeScopeGuide, scopeGuideItems, type ContentInput, type ContentItem, type ContentResult } from "../exam-ai/translate-content";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { ExamStatus } from "../db-enums";
import type { Rulebook, SetupDoc } from "./setup-core";
import { parseOfferedLanguages } from "./exam-languages-core";
import { isPositiveInt } from "../ids";
import { FOREIGN_LANGUAGES, type ForeignLanguage } from "../languages";

type Part = "passage" | "prompt" | "scope_guide" | "followup_sample";

/** content_translations 한 줄. 대상은 셋 중 하나만 채운다 (DB 검사와 같다). */
export type ContentRow = {
  part: Part;
  language: ForeignLanguage;
  questionId: number | null;
  subquestionId: number | null;
  followupSampleId: number | null;
  body: string;
};

/** 줄의 자리 (part + 대상 번호 + 언어). 이미 있는지 비교할 때 쓴다. */
export const rowKey = (r: Pick<ContentRow, "part" | "language" | "questionId" | "subquestionId" | "followupSampleId">) =>
  `${r.part}:${r.questionId ?? r.subquestionId ?? r.followupSampleId}:${r.language}`;

/** 저장된 설정에서 옮길 자리 전부 (언어 없이). status-core readiness가 세는 자리와 같다. */
export function neededSlots(doc: SetupDoc): Omit<ContentRow, "language" | "body">[] {
  const out: Omit<ContentRow, "language" | "body">[] = [];
  for (const q of doc.questions) {
    if (q.id === null) continue;
    out.push({ part: "passage", questionId: q.id, subquestionId: null, followupSampleId: null });
    for (const s of q.subquestions) {
      if (s.id === null) continue;
      out.push({ part: "prompt", questionId: null, subquestionId: s.id, followupSampleId: null });
      out.push({ part: "scope_guide", questionId: null, subquestionId: s.id, followupSampleId: null });
      for (const f of s.commonFollowups) if (f.id !== null) out.push({ part: "followup_sample", questionId: null, subquestionId: null, followupSampleId: f.id });
    }
  }
  return out;
}

/** 언어별로 아직 없는 번역 수. 설정 화면(read)과 [응시 열기] 확인(write readiness)이 같이 쓴다. */
export function missingTranslationCounts(doc: SetupDoc, have: ReadonlySet<string>): Record<ForeignLanguage, number> {
  const slots = neededSlots(doc);
  const count = (language: ForeignLanguage) => slots.filter((slot) => !have.has(rowKey({ ...slot, language }))).length;
  return Object.fromEntries(FOREIGN_LANGUAGES.map((language) => [language, count(language)])) as Record<ForeignLanguage, number>;
}

/** 번역 함수에 넘길 항목. 범위 안내는 쓰인 묶음마다 한 번. */
export function contentItems(doc: SetupDoc, rules: Rulebook): ContentItem[] {
  const items: ContentItem[] = [];
  const bundles = new Set<string>();
  for (const q of doc.questions) {
    if (q.id === null) continue;
    items.push({ key: `passage:${q.id}`, kind: "passage", text: q.passage });
    for (const s of q.subquestions) {
      if (s.id === null) continue;
      items.push({ key: `prompt:${s.id}`, kind: "prompt", text: s.prompt });
      if (s.bundle !== null) bundles.add(s.bundle);
      for (const f of s.commonFollowups) if (f.id !== null) items.push({ key: `followup_sample:${f.id}`, kind: "followup_sample", text: f.body });
    }
  }
  for (const b of [...bundles].sort()) items.push(...scopeGuideItems(b, rules[b as keyof Rulebook]));
  return items;
}

/** 옮긴 글을 content_translations 줄로. 범위 안내 줄이 하나라도 빠진 묶음이 있으면 null (반만 맞는 번역을 넣지 않는다). */
export function rowsFromTranslation(doc: SetupDoc, rules: Rulebook, language: ForeignLanguage, translated: { key: string; text: string }[]): ContentRow[] | null {
  const byKey = new Map(translated.map((t) => [t.key, t.text]));
  const rows: ContentRow[] = [];
  const guides = new Map<string, string | null>();
  for (const slot of neededSlots(doc)) {
    let body: string | null | undefined;
    if (slot.part === "scope_guide") {
      const sub = doc.questions.flatMap((q) => q.subquestions).find((s) => s.id === slot.subquestionId);
      if (!sub || sub.bundle === null) return null;
      if (!guides.has(sub.bundle)) guides.set(sub.bundle, composeScopeGuide(language, sub.bundle, rules[sub.bundle], translated));
      body = guides.get(sub.bundle);
    } else {
      body = byKey.get(`${slot.part}:${slot.questionId ?? slot.subquestionId ?? slot.followupSampleId}`);
    }
    if (!body) return null;
    rows.push({ ...slot, language, body });
  }
  return rows;
}

export type ContentRepo = {
  /** 교수의 로그인 정보로 보이는 시험. 안 보이면 null. */
  findExam(examId: number): Promise<{ status: ExamStatus; doc: SetupDoc; rules: Rulebook; foreignLanguages: ForeignLanguage[] } | null>;
  /** 이미 있는 번역 줄의 자리 (rowKey). */
  existing(examId: number): Promise<Set<string>>;
  /** 빠진 줄만 넣는다. 그사이 다른 요청이 넣은 줄은 건너뛴다. */
  insert(rows: ContentRow[]): Promise<void>;
  /** 저장된 개념어 대응표. 아직 뽑지 않았으면 null (빈 표 []와 다르다). */
  glossary(examId: number): Promise<GlossaryRow[] | null>;
  /** 그 시험의 근거 자료 전부 (쪽 글자). 대응표를 뽑을 때만 부른다. */
  materials(examId: number): Promise<MaterialDoc[]>;
  /** 대응표를 넣는다. 그사이 다른 요청이 넣었으면 건너뛴다 (덮어쓰지 않는다). */
  saveGlossary(examId: number, promptVersion: string, terms: GlossaryRow[]): Promise<void>;
};

export type TranslateContentDeps = {
  prompt: ExamAiPrompt;
  translate: (input: ContentInput, scope: AiCallScope) => Promise<ContentResult>;
  glossaryPrompt: ExamAiPrompt;
  extract: (input: GlossaryInput, scope: AiCallScope) => Promise<GlossaryResult>;
};

export type TranslateContentResult =
  | { ok: true; added: Record<ForeignLanguage, number>; glossaryTerms: number }
  | { ok: false; reason: "invalid" | "not_found" | "not_ready" | "no_content" | "glossary_failed" }
  | { ok: false; reason: "failed"; languages: ForeignLanguage[] };

/** 대응표를 뽑을 때 함께 넘기는 문항 글 (관련 단원의 개념어를 빠뜨리지 않으려고). 제시문과 발문만. */
export function glossaryExamText(doc: SetupDoc): string {
  return doc.questions
    .map((q, i) => [`제시문 ${i + 1}: ${q.passage}`, ...q.subquestions.map((s, j) => `소문항 ${i + 1}-${j + 1}: ${s.prompt}`)].join("\n"))
    .join("\n\n");
}

/**
 * 이번에 옮길 언어. 배열, 비어 있지 않음, 외국어(en·zh)만, 겹침 없음. 아니면 null.
 * 시험이 내놓는(켠) 언어여야 한다: 그 확인은 시험을 읽은 뒤 translateExamContentCore가 한다.
 */
export function parseLanguages(value: unknown): ForeignLanguage[] | null {
  const languages = parseOfferedLanguages(value);
  return languages && languages.length > 0 ? languages : null;
}

export async function translateExamContentCore(
  input: { examId: unknown; languages: unknown },
  repo: ContentRepo,
  deps: TranslateContentDeps,
): Promise<TranslateContentResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  const languages = parseLanguages(input.languages);
  if (!languages) return { ok: false, reason: "invalid" };
  const examId = input.examId;
  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (languages.some((l) => !exam.foreignLanguages.includes(l))) return { ok: false, reason: "invalid" }; // 꺼 둔 언어는 옮기지 않는다
  if (exam.status !== "ready") return { ok: false, reason: "not_ready" };
  const slots = neededSlots(exam.doc);
  if (slots.length === 0) return { ok: false, reason: "no_content" };

  const scope: AiCallScope = { purpose: "translation", examId, attemptId: null };
  let glossary = await repo.glossary(examId);
  if (glossary === null) {
    const materials = await repo.materials(examId);
    let terms: GlossaryRow[] = [];
    if (materials.length > 0) {
      const r = await deps.extract({ prompt: deps.glossaryPrompt, materials, examText: glossaryExamText(exam.doc) }, scope);
      if (r.outcome === "failed") return { ok: false, reason: "glossary_failed" };
      terms = r.terms;
    }
    await repo.saveGlossary(examId, deps.glossaryPrompt.version, terms);
    glossary = (await repo.glossary(examId)) ?? terms; // 그사이 다른 요청이 넣었으면 그 표를 쓴다
  }

  const have = await repo.existing(examId);
  const items = contentItems(exam.doc, exam.rules);
  const added: Record<ForeignLanguage, number> = { en: 0, zh: 0 };
  const failed: ForeignLanguage[] = [];
  await Promise.all(
    languages.map(async (language) => {
      const missing = slots.filter((s) => !have.has(rowKey({ ...s, language })));
      if (missing.length === 0) return;
      const result = await deps.translate({ prompt: deps.prompt, language, glossary, items }, scope);
      const rows = result.outcome === "translated" ? rowsFromTranslation(exam.doc, exam.rules, language, result.items) : null;
      if (!rows) {
        failed.push(language);
        return;
      }
      const fresh = rows.filter((r) => !have.has(rowKey(r)));
      await repo.insert(fresh);
      added[language] = fresh.length;
    }),
  );
  if (failed.length > 0) return { ok: false, reason: "failed", languages: failed.sort() };
  return { ok: true, added, glossaryTerms: glossary.length };
}
