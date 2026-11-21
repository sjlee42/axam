// 답안 번역(문장 번호 유지)·역번역·뜻 달라짐 판정 (translate-shared.ts 머리말의 "확인 질문이 끝난 뒤").
// server-only·next/*·"@/" 경로를 쓰지 않는다.

import type { AiCallScope } from "../ai/claude";
import { uniqueTerms } from "../glossary";
import type { ForeignLanguage } from "../languages";
import { callStructured } from "./common";
import type { ExamAiPrompt } from "./prompt";
import { glossaryBlock, guard, numberedArray, numberedSchema, readNumbered, TRANSLATION_LANGUAGE_NAME, type Failed, type GlossaryTerm, type TranslateDeps } from "./translate-shared";

// ── 2. 답안 번역 (문장 번호 유지) ────────────────────────────────────────────

export type SourceSentence = { position: number; body: string };

export type SentencesInput = {
  prompt: ExamAiPrompt;
  /** 학생의 응시 언어. */
  language: ForeignLanguage;
  glossary: GlossaryTerm[];
  /** 이름과 가리키는 대상을 맞추는 데만 쓴다. 뜻 메모처럼 문항과 떨어진 글이면 null. */
  context: { passage: string; subquestionPrompt: string } | null;
  /** 한 답안 칸의 문장 전부 (position은 sentences.position 그대로). 다시 번역할 때도 전부 넘긴다 (앞뒤 문장이 있어야 읽힌다). */
  sentences: SourceSentence[];
  /** [다시 번역]: 다시 옮길 번호와 그 문장들의 앞 번역. 없으면 처음 번역이다. */
  retranslate?: { positions: number[]; previous: { position: number; ko: string }[] };
};

export type SentencesResult =
  | {
      outcome: "translated";
      /** 처음 번역이면 넘긴 번호 전부, 다시 번역이면 retranslate.positions만. */
      sentences: { position: number; ko: string }[];
      /** 이 글에서 대응표 용어로 옮긴 개념어 (학생이 쓴 말 ↔ 한국어 용어). 번역 확인 때 학생에게 보여 준다. */
      terms: { source: string; ko: string }[];
    }
  | Failed;

export async function translateSentences(input: SentencesInput, scope: AiCallScope, deps: TranslateDeps): Promise<SentencesResult> {
  if (input.sentences.length === 0) return { outcome: "translated", sentences: [], terms: [] };
  const known = new Set(input.sentences.map((s) => s.position));
  const wanted = input.retranslate ? input.retranslate.positions.filter((p) => known.has(p)) : input.sentences.map((s) => s.position);
  if (wanted.length === 0) return { outcome: "translated", sentences: [], terms: [] };

  const text = [
    `<원문_언어>${TRANSLATION_LANGUAGE_NAME[input.language]}</원문_언어>`,
    glossaryBlock(input.glossary, input.language),
    ...(input.context ? [`<제시문>\n${input.context.passage}\n</제시문>`, `<발문>${input.context.subquestionPrompt}</발문>`] : []),
    "<문장>",
    ...input.sentences.map((s) => `[${s.position}] ${guard(s.body)}`),
    "</문장>",
    ...(input.retranslate
      ? [
          `<다시_옮길_번호>${wanted.join(", ")}</다시_옮길_번호>`,
          "<다른_번역>",
          ...input.retranslate.previous.filter((p) => wanted.includes(p.position)).map((p) => `[${p.position}] ${guard(p.ko)}`),
          "</다른_번역>",
        ]
      : []),
  ].join("\n");

  const schema = {
    type: "object",
    properties: {
      sentences: numberedArray("ko"),
      terms: {
        type: "array",
        items: { type: "object", properties: { source: { type: "string" }, ko: { type: "string" } }, required: ["source", "ko"], additionalProperties: false },
      },
    },
    required: ["sentences", "terms"],
    additionalProperties: false,
  };
  const parsed = await callStructured(deps.call, scope, { prompt: input.prompt, content: [{ type: "text", text }], schema });
  if (!parsed.ok) return { outcome: "failed", failure: parsed.failure };
  const rows = readNumbered(parsed.value, "sentences", "ko", wanted);
  if (!rows || !Array.isArray(parsed.value.terms)) return { outcome: "failed", failure: "api_error" };
  const terms = uniqueTerms(
    (parsed.value.terms as unknown[]).flatMap((t) => {
      const o = t as Record<string, unknown> | null;
      return o && typeof o.source === "string" && typeof o.ko === "string" && o.source.trim() && o.ko.trim() ? [{ source: o.source.trim(), ko: o.ko.trim() }] : [];
    }),
  );
  return { outcome: "translated", sentences: wanted.map((position) => ({ position, ko: rows.get(position)! })), terms };
}

// ── 3. 역번역 (원문을 보지 않는다) ───────────────────────────────────────────

export type BackInput = {
  prompt: ExamAiPrompt;
  /** 되돌릴 언어 = 학생의 응시 언어. */
  language: ForeignLanguage;
  glossary: GlossaryTerm[];
  /** translateSentences가 돌려준 한국어 번역문. 원문은 넘기지 않는다. */
  sentences: { position: number; ko: string }[];
};
export type BackResult = { outcome: "translated"; sentences: { position: number; text: string }[] } | Failed;

export async function backTranslate(input: BackInput, scope: AiCallScope, deps: TranslateDeps): Promise<BackResult> {
  if (input.sentences.length === 0) return { outcome: "translated", sentences: [] };
  const text = [
    `<옮길_언어>${TRANSLATION_LANGUAGE_NAME[input.language]}</옮길_언어>`,
    glossaryBlock(input.glossary, input.language),
    "<한국어_문장>",
    ...input.sentences.map((s) => `[${s.position}] ${guard(s.ko)}`),
    "</한국어_문장>",
  ].join("\n");
  const parsed = await callStructured(deps.call, scope, { prompt: input.prompt, content: [{ type: "text", text }], schema: numberedSchema("sentences", "text") });
  if (!parsed.ok) return { outcome: "failed", failure: parsed.failure };
  const positions = input.sentences.map((s) => s.position);
  const rows = readNumbered(parsed.value, "sentences", "text", positions);
  if (!rows) return { outcome: "failed", failure: "api_error" };
  return { outcome: "translated", sentences: positions.map((position) => ({ position, text: rows.get(position)! })) };
}

// ── 4. 뜻 달라짐 판정 ────────────────────────────────────────────────────────

export type CheckInput = {
  prompt: ExamAiPrompt;
  language: ForeignLanguage;
  rows: { position: number; original: string; ko: string; back: string }[];
};
export type CheckResult =
  | {
      outcome: "checked";
      /** changed가 true인 문장만 학생에게 보여 준다 (translation_checks). reason은 교수·팀이 보는 한 줄이고 학생에게는 보이지 않는다. */
      rows: { position: number; changed: boolean; reason: string }[];
    }
  | Failed;

export async function checkMeaning(input: CheckInput, scope: AiCallScope, deps: TranslateDeps): Promise<CheckResult> {
  if (input.rows.length === 0) return { outcome: "checked", rows: [] };
  const text = [
    `<원문_언어>${TRANSLATION_LANGUAGE_NAME[input.language]}</원문_언어>`,
    ...input.rows.map((r) =>
      [`<문장 번호="${r.position}">`, `<원문>${guard(r.original)}</원문>`, `<한국어_번역>${guard(r.ko)}</한국어_번역>`, `<역번역>${guard(r.back)}</역번역>`, "</문장>"].join("\n"),
    ),
  ].join("\n");
  const schema = {
    type: "object",
    properties: {
      rows: {
        type: "array",
        items: {
          type: "object",
          properties: { position: { type: "integer" }, changed: { type: "boolean" }, reason: { type: "string" } },
          required: ["position", "changed", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["rows"],
    additionalProperties: false,
  };
  const parsed = await callStructured(deps.call, scope, { prompt: input.prompt, content: [{ type: "text", text }], schema });
  if (!parsed.ok) return { outcome: "failed", failure: parsed.failure };
  if (!Array.isArray(parsed.value.rows)) return { outcome: "failed", failure: "api_error" };
  const want = new Set(input.rows.map((r) => r.position));
  const got = new Map<number, { changed: boolean; reason: string }>();
  for (const r of parsed.value.rows as unknown[]) {
    const o = r as Record<string, unknown> | null;
    if (!o || typeof o.position !== "number" || !want.has(o.position) || got.has(o.position)) return { outcome: "failed", failure: "api_error" };
    if (typeof o.changed !== "boolean" || typeof o.reason !== "string") return { outcome: "failed", failure: "api_error" };
    got.set(o.position, { changed: o.changed, reason: o.changed ? o.reason.trim() : "" });
  }
  if (got.size !== want.size) return { outcome: "failed", failure: "api_error" };
  return { outcome: "checked", rows: input.rows.map((r) => ({ position: r.position, ...got.get(r.position)! })) };
}
