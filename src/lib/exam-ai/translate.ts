// 번역 함수 (구현순서 B-6·B-7, FRD 10절). 지시문은 translate-prompt.ts.
// 앱(문항 번역, 답안 번역, 번역 확인)과 견본 스크립트(scripts/translate_eval.ts)가 이 함수를 그대로 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 언제 무엇을 부르나 (앱이 넘길 입력과 받을 출력은 각 함수의 Input·Result 타입이다)
//   [최종 완료] 때, 시험마다
//     extractGlossary      근거 자료 PDF → 개념어 대응표. 한 번. 사람이 확인한 뒤 아래 함수들에 넘긴다.
//     translateContent     제시문·발문·범위 안내·공통 확인 질문 → 영어 한 번, 중국어 한 번. content_translations.body가 된다.
//   확인 질문이 끝난 뒤, 외국어 응시의 답안 칸마다 (답안 문장과 확인 답변 문장을 따로 부른다)
//     translateSentences   문장 번호마다 한국어 번역문 → sentence_translations.body
//     backTranslate        그 한국어 번역문만 넘겨 응시 언어로 되돌린다 (원문은 넘기지 않는다)
//     checkMeaning         원문·번역·역번역 → 뜻이 달라진 문장 번호. 그 문장만 translation_checks 한 줄(back_translation = 역번역)
//   학생이 뜻 메모를 남긴 뒤
//     translateSentences   메모를 문장 하나(position 1)로 넘긴다 → translation_checks.memo_ko
//   교수가 [다시 번역]을 누르면
//     translateSentences   같은 문장 목록 + retranslate(다시 옮길 번호, 앞 번역) → sentence_translations에 한 줄 더
//
// 약속
//   * 문장 번호(position)는 넘긴 그대로 돌아온다. 빠지거나 겹치거나 없는 번호가 오면 통째로 실패로 돌려준다 (반만 맞는 번역을 저장하지 않는다).
//   * 원문을 고치는 함수는 없다. 번역문은 늘 따로 저장한다 (FRD 10절).
//   * 한국어 응시는 이 함수들을 부르지 않는다.

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

import type { AiCallScope, AiFailure, ClaudeRequest, ClaudeResult } from "../ai/claude";
import type { Database } from "../supabase/database.types";
import type { BundleRules, MaterialDoc } from "./judge";
import type { ExamAiPrompt } from "./prompt";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];
export type ForeignLanguage = Exclude<ExamLanguage, "ko">;

export type TranslateDeps = { call: (req: ClaudeRequest) => Promise<ClaudeResult> };
type Failed = { outcome: "failed"; failure: AiFailure };

/** 개념어 대응표의 한 줄. 번역어가 없는 언어는 null. */
export type GlossaryTerm = { ko: string; en: string | null; zh: string | null };

const LANGUAGE_NAME: Record<ForeignLanguage, string> = { en: "English", zh: "中文 (简体)" };

// ── 1. 문항 번역 ─────────────────────────────────────────────────────────────

export type ContentKind = "passage" | "prompt" | "scope_item" | "followup_sample";
/** key는 부르는 쪽이 정한다 (예: "passage:12", "prompt:31"). 같은 key로 돌아온다. */
export type ContentItem = { key: string; kind: ContentKind; text: string };

export type ContentInput = {
  prompt: ExamAiPrompt;
  language: ForeignLanguage;
  glossary: GlossaryTerm[];
  /** 한 시험의 항목 전부를 한 번에 넘긴다 (같은 낱말이 항목마다 다르게 옮겨지지 않게). */
  items: ContentItem[];
};
export type ContentResult = { outcome: "translated"; items: { key: string; text: string }[] } | Failed;

export async function translateContent(input: ContentInput, scope: AiCallScope, deps: TranslateDeps): Promise<ContentResult> {
  if (input.items.length === 0) return { outcome: "translated", items: [] };
  const text = [
    `<옮길_언어>${LANGUAGE_NAME[input.language]}</옮길_언어>`,
    glossaryBlock(input.glossary, input.language),
    "<항목>",
    ...input.items.map((it, i) => `<글 번호="${i + 1}" 종류="${it.kind}">\n${guard(it.text)}\n</글>`),
    "</항목>",
  ].join("\n");
  const parsed = await callJson(input.prompt, scope, deps, [{ type: "text", text }], numberedSchema("items", "text"));
  if (!parsed.ok) return parsed.failed;
  const rows = readNumbered(parsed.value, "items", "text", input.items.map((_, i) => i + 1));
  if (!rows) return { outcome: "failed", failure: "api_error" };
  // 모델에는 번호로만 넘긴다 (key에 든 글자를 옮기거나 바꿔 쓰지 못하게). 여기서 key로 되돌린다.
  return { outcome: "translated", items: input.items.map((it, i) => ({ key: it.key, text: rows.get(i + 1)! })) };
}

/** 범위 안내의 줄을 문항 번역 항목으로 편다. 묶음마다 한 번만 넣는다 (같은 묶음이면 모든 소문항이 같은 글을 본다). */
export function scopeGuideItems(bundle: string, rules: Pick<BundleRules, "allowed" | "forbidden">): ContentItem[] {
  return [
    ...rules.allowed.map((text, i) => ({ key: `scope:${bundle}:allowed:${i}`, kind: "scope_item" as const, text })),
    ...rules.forbidden.map((text, i) => ({ key: `scope:${bundle}:forbidden:${i}`, kind: "scope_item" as const, text })),
  ];
}

const SCOPE_HEADING: Record<ForeignLanguage, { allowed: string; forbidden: string }> = {
  en: { allowed: "The exam AI can help with:", forbidden: "The exam AI will not help with:" },
  zh: { allowed: "考试AI可以帮助：", forbidden: "考试AI不会做：" },
};

/**
 * 옮긴 줄들을 범위 안내 번역문 하나로 묶는다 (content_translations의 scope_guide.body, 화면은 줄바꿈 그대로 보여 준다).
 * 머리말은 코드에 고정한다. 모든 시험·모든 학생이 같은 머리말을 본다. 줄이 하나라도 빠졌으면 null.
 */
export function composeScopeGuide(
  language: ForeignLanguage,
  bundle: string,
  rules: Pick<BundleRules, "allowed" | "forbidden">,
  translated: { key: string; text: string }[],
): string | null {
  const byKey = new Map(translated.map((t) => [t.key, t.text]));
  const lines = (side: "allowed" | "forbidden") => rules[side].map((_, i) => byKey.get(`scope:${bundle}:${side}:${i}`));
  const allowed = lines("allowed");
  const forbidden = lines("forbidden");
  if ([...allowed, ...forbidden].some((l) => l === undefined)) return null;
  const head = SCOPE_HEADING[language];
  return [head.allowed, ...allowed.map((l) => `- ${l}`), "", head.forbidden, ...forbidden.map((l) => `- ${l}`)].join("\n");
}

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
    `<원문_언어>${LANGUAGE_NAME[input.language]}</원문_언어>`,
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
  const parsed = await callJson(input.prompt, scope, deps, [{ type: "text", text }], schema);
  if (!parsed.ok) return parsed.failed;
  const rows = readNumbered(parsed.value, "sentences", "ko", wanted);
  if (!rows || !Array.isArray(parsed.value.terms)) return { outcome: "failed", failure: "api_error" };
  const terms = dedupe(
    (parsed.value.terms as unknown[]).flatMap((t) => {
      const o = t as Record<string, unknown> | null;
      return o && typeof o.source === "string" && typeof o.ko === "string" && o.source.trim() && o.ko.trim() ? [{ source: o.source.trim(), ko: o.ko.trim() }] : [];
    }),
    (t) => `${t.source.toLowerCase()}\u0000${t.ko}`,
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
    `<옮길_언어>${LANGUAGE_NAME[input.language]}</옮길_언어>`,
    glossaryBlock(input.glossary, input.language),
    "<한국어_문장>",
    ...input.sentences.map((s) => `[${s.position}] ${guard(s.ko)}`),
    "</한국어_문장>",
  ].join("\n");
  const parsed = await callJson(input.prompt, scope, deps, [{ type: "text", text }], numberedSchema("sentences", "text"));
  if (!parsed.ok) return parsed.failed;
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
    `<원문_언어>${LANGUAGE_NAME[input.language]}</원문_언어>`,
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
  const parsed = await callJson(input.prompt, scope, deps, [{ type: "text", text }], schema);
  if (!parsed.ok) return parsed.failed;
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

// ── 5. 개념어 대응표 ─────────────────────────────────────────────────────────

export type GlossaryInput = {
  prompt: ExamAiPrompt;
  /** 그 시험의 근거 자료 PDF 전부. */
  materials: MaterialDoc[];
  /** 제시문과 발문 (관련 단원의 개념어를 빠뜨리지 않으려고). */
  examText: string;
};
export type GlossaryRow = GlossaryTerm & {
  koVariants: string[];
  /** 영어가 강의자료에 적힌 것이면 true, AI가 통용 용어를 붙인 것이면 false. 사람이 볼 때 false부터 본다. */
  enFromMaterial: boolean;
  page: number | null;
};
export type GlossaryResult = { outcome: "extracted"; terms: GlossaryRow[] } | Failed;

export async function extractGlossary(input: GlossaryInput, scope: AiCallScope, deps: TranslateDeps): Promise<GlossaryResult> {
  const docs: BetaContentBlockParam[] = input.materials.map((m) => ({
    type: "document",
    source: { type: "base64", media_type: "application/pdf", data: m.pdfBase64 },
    title: m.title,
  }));
  const schema = {
    type: "object",
    properties: {
      terms: {
        type: "array",
        items: {
          type: "object",
          properties: {
            ko: { type: "string" },
            ko_variants: { type: "array", items: { type: "string" } },
            en: { type: "string" },
            en_from_material: { type: "boolean" },
            zh: { type: "string" },
            page: { type: "integer" },
          },
          required: ["ko", "ko_variants", "en", "en_from_material", "zh", "page"],
          additionalProperties: false,
        },
      },
    },
    required: ["terms"],
    additionalProperties: false,
  };
  const content: BetaContentBlockParam[] = [...docs, { type: "text", text: `<시험_문항>\n${guard(input.examText)}\n</시험_문항>` }];
  const parsed = await callJson(input.prompt, scope, deps, content, schema);
  if (!parsed.ok) return parsed.failed;
  if (!Array.isArray(parsed.value.terms)) return { outcome: "failed", failure: "api_error" };
  const terms = dedupe(
    (parsed.value.terms as unknown[]).flatMap((t): GlossaryRow[] => {
      const o = t as Record<string, unknown> | null;
      if (!o || typeof o.ko !== "string" || !o.ko.trim()) return [];
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return [
        {
          ko: o.ko.trim(),
          koVariants: Array.isArray(o.ko_variants) ? o.ko_variants.flatMap((v) => (typeof v === "string" && v.trim() ? [v.trim()] : [])) : [],
          en: str(o.en),
          zh: str(o.zh),
          enFromMaterial: o.en_from_material === true,
          page: typeof o.page === "number" && Number.isInteger(o.page) && o.page >= 1 ? o.page : null,
        },
      ];
    }),
    (t) => t.ko,
  );
  return { outcome: "extracted", terms };
}

// ── 같이 쓰는 것 ─────────────────────────────────────────────────────────────

/** 대응표를 "한국어 = 번역어" 줄로. 그 언어의 번역어가 없는 줄은 뺀다. */
function glossaryBlock(glossary: GlossaryTerm[], language: ForeignLanguage): string {
  const lines = glossary.flatMap((g) => (g[language] ? [`${guard(g.ko)} = ${guard(g[language]!)}`] : []));
  return ["<개념어_대응표>", ...(lines.length ? lines : ["없음"]), "</개념어_대응표>"].join("\n");
}

/** 학생 글·번역문이 감싸는 표시를 흉내 내 빠져나가지 못하게 여는 꺾쇠를 전각으로 바꾼다. */
function guard(text: string): string {
  return text.replace(/<(\/?)(옮길_언어|원문_언어|개념어_대응표|항목|글|제시문|발문|문장|다시_옮길_번호|다른_번역|한국어_문장|원문|한국어_번역|역번역|시험_문항)(?=[\s>])/g, "＜$1$2");
}

function dedupe<T>(rows: T[], keyOf: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = keyOf(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const numberedArray = (field: string) => ({
  type: "array",
  items: {
    type: "object",
    properties: { position: { type: "integer" }, [field]: { type: "string" } },
    required: ["position", field],
    additionalProperties: false,
  },
});

const numberedSchema = (list: string, field: string) => ({
  type: "object",
  properties: { [list]: numberedArray(field) },
  required: [list],
  additionalProperties: false,
});

/** 번호마다 글 하나: 넘긴 번호 전부가 한 번씩, 빈 글 없이 와야 한다. 아니면 null. */
function readNumbered(value: Record<string, unknown>, list: string, field: string, positions: number[]): Map<number, string> | null {
  const rows = value[list];
  if (!Array.isArray(rows)) return null;
  const want = new Set(positions);
  const got = new Map<number, string>();
  for (const r of rows as unknown[]) {
    const o = r as Record<string, unknown> | null;
    if (!o || typeof o.position !== "number" || !want.has(o.position) || got.has(o.position)) return null;
    const text = o[field];
    if (typeof text !== "string" || !text.trim()) return null;
    got.set(o.position, text.trim());
  }
  return got.size === want.size ? got : null;
}

async function callJson(
  prompt: ExamAiPrompt,
  scope: AiCallScope,
  deps: TranslateDeps,
  content: BetaContentBlockParam[],
  schema: Record<string, unknown>,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; failed: Failed }> {
  const fail = (failure: AiFailure) => ({ ok: false as const, failed: { outcome: "failed" as const, failure } });
  const result = await deps.call({
    ...scope,
    promptVersion: prompt.version,
    system: [{ type: "text", text: prompt.text }],
    messages: [{ role: "user", content }],
    maxTokens: prompt.maxTokens,
    effort: prompt.effort,
    outputFormat: { type: "json_schema", schema },
  });
  if (!result.ok) return fail(result.failure);
  if (result.message.stop_reason !== "end_turn") return fail("api_error");
  const text = result.message.content.find((b) => b.type === "text")?.text;
  if (text === undefined) return fail("api_error");
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return fail("api_error");
    return { ok: true, value: v as Record<string, unknown> };
  } catch {
    return fail("api_error");
  }
}
