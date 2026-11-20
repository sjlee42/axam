// 문항 번역 만들기 (구현순서 B-6, FRD 5절 "최종 완료"·10절). next/*·server-only에 기대지 않는다. DB는 ContentRepo, AI는 deps로 받는다.
//
// - 준비 완료(ready)에서만 만든다. 그 전에는 문항이 바뀔 수 있고, 응시가 열리면 DB가 번역을 잠근다(content_translations_lock).
//   [응시 열기]는 영어·중국어 번역이 다 있어야 된다(status-core blockersFor "open").
// - 옮길 것: 제시문(문항마다), 소문항 질문, 범위 안내(묶음마다 한 번 옮겨 그 묶음의 소문항 줄마다 같은 글), 공통 확인 질문.
// - 언어마다 한 시험의 항목 전부를 한 번에 옮긴다 (같은 낱말이 항목마다 다르게 옮겨지지 않게). 영어·중국어는 동시에.
// - 이미 있는 번역은 덮어쓰지 않는다. 빠진 것이 있는 언어만 다시 옮기고, 빠진 줄만 넣는다 (멈췄다 다시 눌러도 된다).
// - 개념어 대응표는 아직 어디에 둘지 정하지 않았다(데이터구조 남은 결정 4). 지금은 빈 표로 옮긴다.
import type { AiCallScope } from "../ai/claude";
import type { ContentInput, ContentItem, ContentResult } from "../exam-ai/translate";
import { composeScopeGuide, scopeGuideItems } from "../exam-ai/translate";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { Database } from "../supabase/database.types";
import type { Rulebook, SetupDoc } from "./setup-core";
import { isPositiveInt } from "../ids";
import { FOREIGN_LANGUAGES, type ForeignLanguage } from "../languages";

type ExamStatus = Database["public"]["Enums"]["exam_status"];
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
  findExam(examId: number): Promise<{ status: ExamStatus; doc: SetupDoc; rules: Rulebook } | null>;
  /** 이미 있는 번역 줄의 자리 (rowKey). */
  existing(examId: number): Promise<Set<string>>;
  /** 빠진 줄만 넣는다. 그사이 다른 요청이 넣은 줄은 건너뛴다. */
  insert(rows: ContentRow[]): Promise<void>;
};

export type TranslateContentDeps = {
  prompt: ExamAiPrompt;
  translate: (input: ContentInput, scope: AiCallScope) => Promise<ContentResult>;
};

export type TranslateContentResult =
  | { ok: true; added: Record<ForeignLanguage, number> }
  | { ok: false; reason: "invalid" | "not_found" | "not_ready" | "no_content" }
  | { ok: false; reason: "failed"; languages: ForeignLanguage[] };

export async function translateExamContentCore(input: { examId: unknown }, repo: ContentRepo, deps: TranslateContentDeps): Promise<TranslateContentResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  const examId = input.examId;
  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "ready") return { ok: false, reason: "not_ready" };
  const slots = neededSlots(exam.doc);
  if (slots.length === 0) return { ok: false, reason: "no_content" };

  const have = await repo.existing(examId);
  const items = contentItems(exam.doc, exam.rules);
  const added: Record<ForeignLanguage, number> = { en: 0, zh: 0 };
  const failed: ForeignLanguage[] = [];
  await Promise.all(
    FOREIGN_LANGUAGES.map(async (language) => {
      const missing = slots.filter((s) => !have.has(rowKey({ ...s, language })));
      if (missing.length === 0) return;
      const result = await deps.translate({ prompt: deps.prompt, language, glossary: [], items }, { purpose: "translation", examId, attemptId: null });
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
  return { ok: true, added };
}
