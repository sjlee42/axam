// 답안지 하이라이트 (FRD 9절). 지시문은 highlight-prompt.ts.
// 앱(교수 답안지 준비)과 견본 스크립트(scripts/answer_sheet_eval.ts)가 이 함수를 그대로 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 하이라이트 세 가지가 어디서 나오나
//   1. 기준 관련 문장          classifySentences (Claude). 문장 번호마다 관련된 기준 항목 번호 → highlights (sentence, rubric_item)
//   2. AI 답변을 옮긴 문장     findCopiedSentences (글자 유사도, Claude를 부르지 않는다) → highlights (sentence, ai_turn)
//                              진하게·옅게는 sentences.is_human_part로 정한다 (사람의 몫이면 진하게)
//   3. 확인 답변과 어긋나는 문장  저장하지 않는다. 확인 질문의 인용 문장 + 가장 최근 판정(안 맞음)에서 나온다 (verdict.ts, 데이터구조)
//
// 사람의 몫 표시(sentences.is_human_part)는 확인 질문을 만들 때 적힌다. 확인 질문 생성이 실패해 비어 있는 문장만
// classifySentences가 돌려준 값으로 채운다. 이미 적힌 값은 바꾸지 않는다 (한 번 적히면 고정, 데이터구조).
// 인용은 번호로만 주고받는다. 문장 글은 화면이 sentences에서 그대로 보여 준다.

import type { AiCallScope, AiFailure, ClaudeRequest, ClaudeResult } from "../ai/claude";
import type { Database } from "../supabase/database.types";
import { splitSentences } from "../sentences";
import type { ExamAiPrompt } from "./prompt";

type Bundle = Database["public"]["Enums"]["bundle"];

// ── 1. 기준 관련 문장 + 사람의 몫 ────────────────────────────────────────────

export type RubricItem = { /** rubric_items.position (소문항 안의 번호). */ position: number; name: string; description: string };

export type ClassifyInput = {
  /** 지시문 (highlight-prompt.ts). 버전이 ai_calls에 남는다. */
  prompt: ExamAiPrompt;
  /** 묶음 없음(null)은 AI 꺼짐이라 A처럼 다룬다. */
  bundle: Bundle | null;
  /** 이 묶음에서 사람의 몫인 것 = 규칙표의 "하면 안 됨". 확인 질문 함수에 넘기는 것과 같은 값이다. */
  humanPart: string[];
  passage: string;
  subquestionPrompt: string;
  /** 이 소문항의 채점 기준 항목 전부. */
  rubric: RubricItem[];
  /** 제출한 답안을 나눈 문장 (position은 sentences.position 그대로, 확인 답변 문장 제외). */
  sentences: { position: number; body: string }[];
};

export type SentenceMark = {
  position: number;
  /** 관련된 기준 항목의 번호 (rubric_items.position). 없으면 빈 목록. */
  rubricItems: number[];
  /** sentences.is_human_part가 비어 있는 문장에만 쓴다. */
  isHumanPart: boolean;
};

export type ClassifyResult = { outcome: "classified"; sentences: SentenceMark[] } | { outcome: "failed"; failure: AiFailure };

export type HighlightDeps = { call: (req: ClaudeRequest) => Promise<ClaudeResult> };

const SCHEMA = {
  type: "object",
  properties: {
    sentences: {
      type: "array",
      items: {
        type: "object",
        properties: { position: { type: "integer" }, rubric_items: { type: "array", items: { type: "integer" } }, is_human_part: { type: "boolean" } },
        required: ["position", "rubric_items", "is_human_part"],
        additionalProperties: false,
      },
    },
  },
  required: ["sentences"],
  additionalProperties: false,
};

export async function classifySentences(input: ClassifyInput, scope: AiCallScope, deps: HighlightDeps): Promise<ClassifyResult> {
  if (input.sentences.length === 0) return { outcome: "classified", sentences: [] };
  const result = await deps.call({
    ...scope,
    promptVersion: input.prompt.version,
    system: [{ type: "text", text: input.prompt.text }],
    messages: [{ role: "user", content: [{ type: "text", text: buildText(input) }] }],
    maxTokens: input.prompt.maxTokens,
    effort: input.prompt.effort,
    outputFormat: { type: "json_schema", schema: SCHEMA },
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  if (result.message.stop_reason !== "end_turn") return { outcome: "failed", failure: "api_error" };
  const text = result.message.content.find((b) => b.type === "text")?.text;
  return (text === undefined ? null : parseOutput(text, input)) ?? { outcome: "failed", failure: "api_error" };
}

function buildText(input: ClassifyInput): string {
  const bundle = input.bundle ?? "A";
  const human = bundle === "A" ? ["이 소문항의 답이 되는 것 전부 (AI 꺼짐)"] : input.humanPart;
  return [
    "<이_소문항>",
    `묶음: ${bundle}`,
    "사람의 몫 (학생이 스스로 해야 하는 일):",
    ...human.map((x) => `  - ${x}`),
    `제시문:\n${input.passage}`,
    `발문: ${input.subquestionPrompt}`,
    "</이_소문항>",
    "",
    "<채점_기준>",
    ...(input.rubric.length ? input.rubric.map((r) => `[${r.position}] ${r.name}: ${r.description}`) : ["없음"]),
    "</채점_기준>",
    "",
    "<답안_문장>",
    ...input.sentences.map((s) => `[${s.position}] ${guard(s.body)}`),
    "</답안_문장>",
  ].join("\n");
}

/** 학생 글이 감싸는 표시를 흉내 내 빠져나가지 못하게 꺾쇠를 전각으로 바꾼다. */
function guard(text: string): string {
  return text.replace(/<(\/?)(이_소문항|채점_기준|답안_문장)>/g, "＜$1$2＞");
}

function parseOutput(text: string, input: ClassifyInput): ClassifyResult | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || !Array.isArray((v as Record<string, unknown>).sentences)) return null;

  // 문장 표시는 넘긴 문장 하나에 하나씩 (빠짐·덧붙임·겹침 없이). 기준 항목 번호는 넘긴 것만.
  const positions = new Set(input.sentences.map((s) => s.position));
  const known = new Set(input.rubric.map((r) => r.position));
  const marks = new Map<number, SentenceMark>();
  for (const s of (v as { sentences: unknown[] }).sentences) {
    if (typeof s !== "object" || s === null) return null;
    const { position, rubric_items, is_human_part } = s as Record<string, unknown>;
    if (typeof position !== "number" || !positions.has(position) || marks.has(position)) return null;
    if (typeof is_human_part !== "boolean" || !Array.isArray(rubric_items)) return null;
    if (!rubric_items.every((n): n is number => typeof n === "number" && known.has(n))) return null;
    marks.set(position, { position, rubricItems: [...new Set(rubric_items)].sort((a, b) => a - b), isHumanPart: is_human_part });
  }
  if (marks.size !== positions.size) return null;
  return { outcome: "classified", sentences: input.sentences.map((s) => marks.get(s.position)!) };
}

// ── 2. AI 답변을 옮긴 문장 (글자 유사도) ─────────────────────────────────────

/**
 * 유사도 기준값 (제안). FRD는 기준값을 정하지 않았다. 견본에서 어미만 바꿔 옮긴 문장이 0.74~0.95, 낱말 몇 개를 바꿔 옮긴 문장이 0.70,
 * 같은 개념을 자기 말로 바꿔 쓴 문장이 0.39~0.40, 다른 내용의 문장이 0.25 아래였다 (03_검증/답안지_지시문_메모.md).
 * 0.40과 0.70 사이에 뒀다. 팀이 시범 답안으로 다시 정한다.
 */
export const COPY_THRESHOLD = 0.6;

/** 너무 짧은 문장은 견주지 않는다 (공백·문장부호를 뺀 글자 수). 짧은 문장은 우연히 겹친다. */
export const COPY_MIN_LENGTH = 10;

export type CopyMatch = {
  /** 답안 문장 번호. */
  position: number;
  /** 겹친 시험 AI 대화 (ai_turns.id). */
  turnId: number;
  /** 그 대화의 답변 문장 가운데 가장 많이 겹친 문장과의 유사도 (0~1). */
  similarity: number;
};

/** 견주기 전에 다듬는다: 글자 모양을 맞추고(NFKC, 소문자) 공백과 문장부호를 뺀다. 띄어쓰기나 마침표만 바꾼 것은 같은 글이다. */
export function normalizeForCopy(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function bigrams(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i + 2 <= text.length; i++) {
    const g = text.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/**
 * 두 글의 글자 유사도 (0~1). 이웃한 두 글자 묶음이 얼마나 겹치는지로 잰다 (Dice 계수, 같은 묶음은 나온 횟수만큼 센다).
 * 순서를 조금 바꾸거나 어미만 바꾼 글은 높게, 같은 낱말 몇 개만 겹치는 글은 낮게 나온다.
 */
export function charSimilarity(a: string, b: string): number {
  const x = normalizeForCopy(a);
  const y = normalizeForCopy(b);
  if (x.length < 2 || y.length < 2) return x === y && x.length > 0 ? 1 : 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let common = 0;
  for (const [g, n] of bx) common += Math.min(n, by.get(g) ?? 0);
  return (2 * common) / (x.length - 1 + (y.length - 1));
}

/**
 * 답안 문장과 같은 답안 칸의 시험 AI 답변 문장을 하나씩 견줘, 기준값을 넘는 (문장, 대화) 짝을 돌려준다 (FRD 9절).
 * 한 문장이 여러 대화와 겹치면 대화마다 한 줄이다. 한 대화 안에서는 가장 많이 겹친 문장의 값만 남긴다.
 * replies에는 시험 AI가 답한 글만 넣는다 (거절 글은 넣지 않는다).
 */
export function findCopiedSentences(
  sentences: readonly { position: number; body: string }[],
  replies: readonly { turnId: number; reply: string }[],
  threshold: number = COPY_THRESHOLD,
): CopyMatch[] {
  const replySentences = replies.map((r) => ({ turnId: r.turnId, parts: splitSentences(r.reply) }));
  const out: CopyMatch[] = [];
  for (const s of sentences) {
    if (normalizeForCopy(s.body).length < COPY_MIN_LENGTH) continue;
    for (const r of replySentences) {
      const best = Math.max(0, ...r.parts.map((p) => charSimilarity(s.body, p)));
      if (best >= threshold) out.push({ position: s.position, turnId: r.turnId, similarity: Math.round(best * 100) / 100 });
    }
  }
  return out;
}
