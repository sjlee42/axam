// 확인 질문 생성 함수 (구현순서 A-6 첫째). 제출한 답안 칸 하나에서 확인 질문 하나를 만든다 (FRD 7절).
// 앱(학생 모듈의 확인 질문 준비)과 견본 답안 스크립트가 이 함수를 그대로 쓴다. 따로 가지면 스크립트가 실제 질문이 아닌 것을 잰다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다.
//
// 한 번 불러 두 가지를 같이 받는다.
//   * 답안 문장마다 사람의 몫(적용·판단)인지: sentences.is_human_part에 적는다. 하이라이트 진하기도 이 값을 쓴다 (데이터구조).
//   * 사람의 몫 문장 하나를 인용한 질문. 인용 문장은 번호로만 받는다. 문장 글은 화면이 sentences에서 그대로 보여 주므로
//     "답안에 없는 문장을 인용"하는 일이 생기지 않는다 (FRD 7절 완료 기준).
// 질문 유형은 규칙표의 followup_kinds 안에서만 고른다. A 묶음은 규칙표에 있어도 조건 변화를 쓰지 않는다.

import type { AiCallScope, AiFailure, ClaudeRequest, ClaudeResult } from "../ai/claude";
import type { Database } from "../supabase/database.types";
import type { ExamAiPrompt } from "./prompt";

export type FollowupKind = Database["public"]["Enums"]["followup_kind"];
type Bundle = Database["public"]["Enums"]["bundle"];
type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export type FollowupInput = {
  /** 지시문 (followup-prompt.ts). 버전이 ai_calls에 남는다. */
  prompt: ExamAiPrompt;
  /** 묶음 없음(null)은 AI 꺼짐이라 A처럼 다룬다. */
  bundle: Bundle | null;
  /** 규칙표의 이 묶음 followup_kinds. */
  kinds: FollowupKind[];
  /** 이 묶음에서 사람의 몫인 것 = 규칙표의 "하면 안 됨" (AI가 대신하면 안 되는 일). A는 "답이 되는 것 전부". */
  humanPart: string[];
  passage: string;
  subquestionPrompt: string;
  language: ExamLanguage;
  /** 제출한 답안을 나눈 문장 (position은 1부터). */
  sentences: { position: number; body: string }[];
  /** 같은 답안 칸에서 시험 AI가 답한 글. 거의 그대로 옮긴 문장이 사람의 몫이면 그 문장을 먼저 고른다 (FRD 7절). */
  aiReplies: string[];
};

export type HumanPartMark = { position: number; isHumanPart: boolean };

export type FollowupResult =
  | { outcome: "generated"; humanPart: HumanPartMark[]; quotePosition: number; kind: FollowupKind; question: string }
  /** 인용할 사람의 몫 문장이 없다 (빈 답안 포함). 공통 질문으로 넘어간다. */
  | { outcome: "no_quote"; humanPart: HumanPartMark[] }
  | { outcome: "failed"; failure: AiFailure };

export type FollowupDeps = { call: (req: ClaudeRequest) => Promise<ClaudeResult> };

const LANGUAGE_NAME: Record<ExamLanguage, string> = { ko: "한국어", en: "English", zh: "中文" };

/** 고를 수 있는 질문 유형. A(와 묶음 없음)는 조건 변화를 쓰지 않는다: 기억을 묻는 문항이 적용을 묻는 문항으로 바뀐다. */
export function allowedKinds(bundle: Bundle | null, kinds: FollowupKind[]): FollowupKind[] {
  const out = kinds.filter((k) => !((bundle === null || bundle === "A") && k === "condition_change"));
  return out.length > 0 ? out : ["reason"];
}

function outputSchema(kinds: FollowupKind[]) {
  return {
    type: "object",
    properties: {
      sentences: {
        type: "array",
        items: {
          type: "object",
          properties: { position: { type: "integer" }, is_human_part: { type: "boolean" } },
          required: ["position", "is_human_part"],
          additionalProperties: false,
        },
      },
      quote_position: { type: "integer" },
      kind: { type: "string", enum: kinds },
      question: { type: "string" },
    },
    required: ["sentences", "quote_position", "kind", "question"],
    additionalProperties: false,
  };
}

export async function generateFollowupQuestion(input: FollowupInput, scope: AiCallScope, deps: FollowupDeps): Promise<FollowupResult> {
  if (input.sentences.length === 0) return { outcome: "no_quote", humanPart: [] };
  const kinds = allowedKinds(input.bundle, input.kinds);

  const result = await deps.call({
    ...scope,
    promptVersion: input.prompt.version,
    system: [{ type: "text", text: input.prompt.text }],
    messages: [{ role: "user", content: [{ type: "text", text: buildText(input, kinds) }] }],
    maxTokens: input.prompt.maxTokens,
    effort: input.prompt.effort,
    outputFormat: { type: "json_schema", schema: outputSchema(kinds) },
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  if (result.message.stop_reason !== "end_turn") return { outcome: "failed", failure: "api_error" };
  const text = result.message.content.find((b) => b.type === "text")?.text;
  const parsed = text === undefined ? null : parseOutput(text, input, kinds);
  return parsed ?? { outcome: "failed", failure: "api_error" };
}

function buildText(input: FollowupInput, kinds: FollowupKind[]): string {
  const bundle = input.bundle ?? "A";
  const human = bundle === "A" ? ["이 소문항의 답이 되는 것 전부 (AI 꺼짐)"] : input.humanPart;
  return [
    "<이_소문항>",
    `묶음: ${bundle}`,
    "사람의 몫 (학생이 스스로 해야 하는 일):",
    ...human.map((x) => `  - ${x}`),
    `고를 수 있는 질문 유형: ${kinds.join(", ")}`,
    `제시문:\n${input.passage}`,
    `발문: ${input.subquestionPrompt}`,
    `학생 응시 언어: ${LANGUAGE_NAME[input.language]} (question은 이 언어로)`,
    "</이_소문항>",
    "",
    "<답안_문장>",
    ...input.sentences.map((s) => `[${s.position}] ${guard(s.body)}`),
    "</답안_문장>",
    "",
    "<시험_AI_답변>",
    ...(input.aiReplies.length ? input.aiReplies.map((r, i) => `(${i + 1}) ${guard(r)}`) : ["없음"]),
    "</시험_AI_답변>",
  ].join("\n");
}

/** 학생 글·AI 답변이 감싸는 표시를 흉내 내 빠져나가지 못하게 꺾쇠를 전각으로 바꾼다. */
function guard(text: string): string {
  return text.replace(/<(\/?)(이_소문항|답안_문장|시험_AI_답변)>/g, "＜$1$2＞");
}

function parseOutput(text: string, input: FollowupInput, kinds: FollowupKind[]): FollowupResult | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.sentences) || !Number.isInteger(o.quote_position) || typeof o.question !== "string") return null;

  // 문장 표시는 넘긴 문장 하나에 하나씩 (빠짐·덧붙임·겹침 없이)
  const positions = new Set(input.sentences.map((s) => s.position));
  const marks = new Map<number, boolean>();
  for (const s of o.sentences as unknown[]) {
    if (typeof s !== "object" || s === null) return null;
    const { position, is_human_part } = s as Record<string, unknown>;
    if (typeof position !== "number" || !positions.has(position) || marks.has(position) || typeof is_human_part !== "boolean") return null;
    marks.set(position, is_human_part);
  }
  if (marks.size !== positions.size) return null;
  const humanPart = input.sentences.map((s) => ({ position: s.position, isHumanPart: marks.get(s.position)! }));

  const quote = o.quote_position as number;
  if (quote === 0) return { outcome: "no_quote", humanPart };
  if (marks.get(quote) !== true) return null; // 답안에 없는 문장, 또는 개념 설명 문장
  if (typeof o.kind !== "string" || !(kinds as string[]).includes(o.kind)) return null;
  const question = o.question.trim();
  if (!question) return null;
  return { outcome: "generated", humanPart, quotePosition: quote, kind: o.kind as FollowupKind, question };
}
