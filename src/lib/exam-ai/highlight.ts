// 답안지 하이라이트 (FRD 9절). 지시문은 highlight-prompt.ts.
// 앱(교수 답안지 준비)과 견본 스크립트(scripts/answer_sheet_eval.ts)가 이 함수를 그대로 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 하이라이트 세 가지가 어디서 나오나
//   1. 기준 관련 문장          classifySentences (Claude). 문장 번호마다 관련된 기준 항목 번호 → highlights (sentence, rubric_item)
//   2. AI 답변을 옮긴 문장     findCopiedSentences (글자 겹침, Claude를 부르지 않는다) → highlights (sentence, ai_turn)
//                              진하게·옅게는 sentences.is_human_part로 정한다 (사람의 몫이면 진하게)
//   3. 확인 답변과 어긋나는 문장  저장하지 않는다. 확인 질문의 인용 문장 + 가장 최근 판정(안 맞음)에서 나온다 (verdict.ts, 데이터구조)
//
// 사람의 몫 표시(sentences.is_human_part)는 확인 질문을 만들 때 적힌다. 확인 질문 생성이 실패해 비어 있는 문장만
// classifySentences가 돌려준 값으로 채운다. 이미 적힌 값은 바꾸지 않는다 (한 번 적히면 고정, 데이터구조).
// 인용은 번호로만 주고받는다. 문장 글은 화면이 sentences에서 그대로 보여 준다.

import type { AiCallScope, AiFailure } from "../ai/claude";
import type { Database } from "../supabase/database.types";
import { splitSentences } from "../sentences";
import { callStructured, guardTags, type CallFn } from "./common";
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

export type HighlightDeps = { call: CallFn };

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
  const result = await callStructured(deps.call, scope, {
    prompt: input.prompt,
    content: [{ type: "text", text: buildText(input) }],
    schema: SCHEMA,
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  return parseOutput(result.value, input) ?? { outcome: "failed", failure: "api_error" };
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

/** 학생 글이 감싸는 표시. buildText가 쓰는 표시 전부다. */
const TAGS = ["이_소문항", "채점_기준", "답안_문장"] as const;

/** 학생 글이 감싸는 표시를 흉내 내 빠져나가지 못하게 한다. */
const guard = (text: string) => guardTags(text, TAGS);

function parseOutput(v: Record<string, unknown>, input: ClassifyInput): ClassifyResult | null {
  if (!Array.isArray(v.sentences)) return null;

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

// ── 2. AI 답변을 옮긴 문장 (글자 겹침) ───────────────────────────────────────

/**
 * 기준값 (제안). FRD는 기준값을 정하지 않았다. 값은 "답안 문장이 AI 답변 문장에 얼마나 들어 있나"다 (charSimilarity).
 * 확인 질문 견본(scripts/followup-eval/samples.ts)에서 어미만 바꿔 옮긴 문장이 0.92~0.96, 낱말 몇 개를 바꿔 옮긴 정의가 0.76,
 * 긴 AI 문장의 구절을 옮긴 문장이 0.76, 같은 개념을 자기 말로 바꿔 쓴 문장이 0.41~0.42, 다른 내용의 문장이 0.26 아래였다.
 * 0.42와 0.72 사이에 뒀다. 팀이 시범 답안으로 다시 정한다.
 */
export const COPY_THRESHOLD = 0.6;

/**
 * 너무 짧은 문장은 견주지 않는다 (공백·문장부호를 뺀 글자 수). 짧은 문장은 우연히 겹친다.
 * 값을 답안 문장 쪽에서만 재므로(긴 AI 문장 쪽 길이는 벌점이 없다) 짧은 문장일수록 흔한 두 글자 몇 개로 기준값을 넘기 쉽다.
 */
export const COPY_MIN_LENGTH = 10;

export type CopyMatch = {
  /** 답안 문장 번호. */
  position: number;
  /** 겹친 시험 AI 대화 (ai_turns.id). */
  turnId: number;
  /** 그 대화의 답변 문장 가운데 가장 많이 겹친 문장에 이 답안 문장이 들어 있는 정도 (0~1, charSimilarity). */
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
 * 답안 문장(sentence)이 AI 답변 문장(source)에 얼마나 들어 있나 (0~1). 방향이 있다: 앞이 답안, 뒤가 AI 답변이다.
 * 답안 문장의 이웃한 두 글자 묶음 가운데 AI 문장에도 있는 것의 몫이다 (같은 묶음은 나온 횟수만큼 센다).
 * 순서를 조금 바꾸거나 어미만 바꾼 글은 높게, 같은 낱말 몇 개만 겹치는 글은 낮게 나온다.
 *
 * 두 글을 같은 무게로 보는 Dice 계수를 쓰지 않는 까닭: AI의 긴 문장에서 구절 하나를 거의 그대로 옮기면, 옮긴 부분은 같아도
 * AI 문장이 길다는 것만으로 값이 낮아졌다 (배포본에서 중국어 답안이 0.46으로 빠졌다. 이 값으로는 0.76). 언어와 상관없이 같다.
 */
export function charSimilarity(sentence: string, source: string): number {
  const x = normalizeForCopy(sentence);
  const y = normalizeForCopy(source);
  if (x.length < 2 || y.length < 2) return x === y && x.length > 0 ? 1 : 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let common = 0;
  for (const [g, n] of bx) common += Math.min(n, by.get(g) ?? 0);
  return common / (x.length - 1);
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
