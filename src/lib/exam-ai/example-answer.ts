// 예시 답안 만들기 (FRD 5절 "확인 질문 샘플 검토"). 지시문은 example-answer-prompt.ts.
// 누수 점검의 정보 모음(허용 질문만으로 받을 수 있는 답)으로 학생이 낼 법한 답안을 최대 3개 만든다.
// 확인 질문 샘플은 이 답안을 학생 답안처럼 문장으로 나눠 확인 질문 생성 함수(followup.ts)에 그대로 넣어 만든다 (lib/professor/followup-samples-core.ts).
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.

import type { AiCallScope, AiFailure } from "../ai/claude";
import { callStructured, guardTags, type CallFn } from "./common";
import type { ExamAiPrompt } from "./prompt";

/** 한 번에 만드는 예시 답안 수의 상한. */
export const MAX_EXAMPLE_ANSWERS = 3;

export type ExampleAnswerInput = {
  prompt: ExamAiPrompt;
  passage: string;
  subquestionPrompt: string;
  charLimit: number;
  /** 정보 모음: 답한 허용 질문과 시험 AI의 답. */
  collected: { request: string; reply: string }[];
};

export type ExampleAnswerResult = { outcome: "made"; answers: string[] } | { outcome: "failed"; failure: AiFailure };

export type ExampleAnswerDeps = { call: CallFn };

const SCHEMA = {
  type: "object",
  properties: { answers: { type: "array", items: { type: "string" } } },
  required: ["answers"],
  additionalProperties: false,
};

export async function makeExampleAnswers(input: ExampleAnswerInput, scope: AiCallScope, deps: ExampleAnswerDeps): Promise<ExampleAnswerResult> {
  const result = await callStructured(deps.call, scope, {
    prompt: input.prompt,
    content: [{ type: "text", text: buildText(input) }],
    schema: SCHEMA,
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  const answers = parseAnswers(result.value);
  return answers ? { outcome: "made", answers } : { outcome: "failed", failure: "api_error" };
}

function buildText(input: ExampleAnswerInput): string {
  return [
    "<문항>",
    `제시문:\n${guard(input.passage.trim() || "(없음)")}`,
    `발문: ${guard(input.subquestionPrompt)}`,
    `글자 수 한도: ${input.charLimit}자`,
    "</문항>",
    "",
    "<정보_모음>",
    ...(input.collected.length
      ? input.collected.map((c, i) => `(${i + 1}) 질문: ${guard(c.request)}\n답: ${guard(c.reply)}`)
      : ["없음"]),
    "</정보_모음>",
  ].join("\n");
}

const TAGS = ["문항", "정보_모음"] as const;

const guard = (text: string) => guardTags(text, TAGS);

/** 빈 답안은 버리고 앞에서 최대 3개. 하나도 없으면 null. */
function parseAnswers(o: Record<string, unknown>): string[] | null {
  if (!Array.isArray(o.answers) || o.answers.some((a) => typeof a !== "string")) return null;
  const answers = (o.answers as string[]).map((a) => a.trim()).filter((a) => a !== "").slice(0, MAX_EXAMPLE_ANSWERS);
  return answers.length ? answers : null;
}
