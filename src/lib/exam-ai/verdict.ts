// 확인 답 일치 판정 함수 (FRD 9절 "확인 답 일치"). 지시문은 verdict-prompt.ts.
// 앱(교수 답안지 준비)과 견본 스크립트(scripts/answer_sheet_eval.ts)가 이 함수를 그대로 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 언제 부르나: 확인 질문이 끝난 뒤, 확인 질문 하나에 한 번 (followup_questions 한 줄 → followup_verdicts 한 줄).
//   * 인용 문장은 번호로 넘긴다 (followup_questions가 가리키는 sentences.position). 공통 질문이면 null.
//   * 답변이 비어 있으면 Claude를 부르지 않고 "답 없음"을 돌려준다.
//   * 판정은 교수 참고다. 점수가 아니고, 학생 화면에는 나가지 않는다.
//   * 다시 돌리면 판정이 달라질 수 있다. 앱은 줄을 쌓고 가장 최근 줄을 쓴다 (데이터구조).

import type { AiCallScope, AiFailure, ClaudeRequest, ClaudeResult } from "../ai/claude";
import type { Database } from "../supabase/database.types";
import type { FollowupKind } from "./followup";
import type { ExamAiPrompt } from "./prompt";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];

/** followup_verdicts.verdict (DB check와 같은 목록): 맞음, 일부 맞음, 안 맞음, 답 없음. */
export const VERDICTS = ["match", "partial", "mismatch", "no_answer"] as const;
export type Verdict = (typeof VERDICTS)[number];

export type VerdictInput = {
  /** 지시문 (verdict-prompt.ts). 버전이 ai_calls에 남는다. */
  prompt: ExamAiPrompt;
  kind: FollowupKind;
  /** 학생의 응시 언어 (답안과 답변의 언어). 이유는 언제나 한국어로 받는다. */
  language: ExamLanguage;
  passage: string;
  subquestionPrompt: string;
  /** 제출한 답안의 문장 전부 (position은 sentences.position 그대로). 인용 문장의 앞뒤를 읽으려고 넘긴다. */
  sentences: { position: number; body: string }[];
  /** 확인 질문이 인용한 문장 번호. 공통 질문(인용 없음)이면 null. */
  quotePosition: number | null;
  /** 확인 질문 글 (학생이 본 그대로). */
  question: string;
  /** 확인 답변 글 (학생이 쓴 그대로). */
  reply: string;
};

export type VerdictResult =
  /** reason은 교수 화면에 보이는 한국어 한 줄이다. */
  | { outcome: "judged"; verdict: Verdict; reason: string }
  | { outcome: "failed"; failure: AiFailure };

export type VerdictDeps = { call: (req: ClaudeRequest) => Promise<ClaudeResult> };

/** 답변이 비어 있을 때의 이유 한 줄 (Claude를 부르지 않는다). */
export const EMPTY_REPLY_REASON = "확인 답변이 비어 있다.";

const LANGUAGE_NAME: Record<ExamLanguage, string> = { ko: "한국어", en: "English", zh: "中文" };

const SCHEMA = {
  type: "object",
  properties: { verdict: { type: "string", enum: VERDICTS }, reason: { type: "string" } },
  required: ["verdict", "reason"],
  additionalProperties: false,
};

export async function judgeFollowupAnswer(input: VerdictInput, scope: AiCallScope, deps: VerdictDeps): Promise<VerdictResult> {
  if (input.reply.trim() === "") return { outcome: "judged", verdict: "no_answer", reason: EMPTY_REPLY_REASON };
  // 답안에 없는 번호를 인용했다고 넘기면 판정할 대상이 없다 (앱의 잘못된 입력)
  if (input.quotePosition !== null && !input.sentences.some((s) => s.position === input.quotePosition)) return { outcome: "failed", failure: "api_error" };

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
  return (text === undefined ? null : parseOutput(text)) ?? { outcome: "failed", failure: "api_error" };
}

function buildText(input: VerdictInput): string {
  return [
    "<문항>",
    `제시문:\n${input.passage}`,
    `발문: ${input.subquestionPrompt}`,
    `학생 응시 언어: ${LANGUAGE_NAME[input.language]}`,
    "</문항>",
    "",
    "<답안_문장>",
    ...input.sentences.map((s) => `[${s.position}] ${guard(s.body)}`),
    "</답안_문장>",
    "",
    `<인용_문장_번호>${input.quotePosition ?? "없음"}</인용_문장_번호>`,
    "",
    `<확인_질문 유형="${input.kind}">`,
    guard(input.question),
    "</확인_질문>",
    "",
    "<확인_답변>",
    guard(input.reply),
    "</확인_답변>",
  ].join("\n");
}

/** 학생 글이 감싸는 표시를 흉내 내 빠져나가지 못하게 꺾쇠를 전각으로 바꾼다. */
function guard(text: string): string {
  return text.replace(/<(\/?)(문항|답안_문장|인용_문장_번호|확인_질문|확인_답변)/g, "＜$1$2");
}

function parseOutput(text: string): VerdictResult | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.verdict !== "string" || !(VERDICTS as readonly string[]).includes(o.verdict) || typeof o.reason !== "string") return null;
  // 이유는 한 줄이다 (FRD 9절). 줄바꿈이 오면 한 줄로 잇는다
  const reason = o.reason.replace(/\s*\n\s*/g, " ").trim();
  if (!reason) return null;
  return { outcome: "judged", verdict: o.verdict as Verdict, reason };
}

/** 학생 목록의 "확인 답 일치: 맞음 n · 일부 맞음 n · 안 맞음 n · 답 없음 n" (FRD 9절). 백분율은 내지 않는다. */
export function tallyVerdicts(verdicts: readonly Verdict[]): Record<Verdict, number> {
  const out: Record<Verdict, number> = { match: 0, partial: 0, mismatch: 0, no_answer: 0 };
  for (const v of verdicts) out[v]++;
  return out;
}
