// 시험 전 AI 점검: 아주 짧은 Claude 호출 1번으로 열쇠·크레딧·모델 응답을 보고 한 줄로 찍는다. 시범·시험 전에 돌린다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/ai_preflight.ts [--model claude-sonnet-5-5]
//
//   * 기본 모델은 Haiku(claude-haiku-5-5). 열쇠·크레딧 확인은 이것으로 충분하다.
//     실제 모델(시험 AI claude-sonnet-5-5, 그 밖의 용도 claude-opus-5-5)이 답하는지 보려면
//     AI_TEST_MODEL을 빼고 --model로 돌린다: AI_TEST_MODEL= pnpm exec tsx --env-file=.env.local scripts/ai_preflight.ts --model claude-sonnet-5-5
//   * 크레딧 잔액을 읽는 API는 없어서, 실제로 한 번 불러 보는 것이 점검이다. 크레딧이 없으면 0.3초쯤에 400으로 실패한다.
//   * ai_calls에는 purpose 'test'(시험 없음), 지시문 버전 'preflight-v1'로 한 줄 남는다.
//   * 성공이면 종료 코드 0, 실패면 1.

import { parseArgs } from "node:util";

import { callClaude, MODELS } from "../src/lib/ai/claude";
import { connect, connectClaude } from "./lib/common";

async function main() {
  const { values } = parseArgs({ options: { model: { type: "string" } } });
  const model = values.model || process.env.AI_TEST_MODEL || MODELS.haiku;
  const r = await callClaude(
    {
      purpose: "test",
      examId: null,
      promptVersion: "preflight-v1",
      model,
      system: [{ type: "text", text: "Reply with the single word: ok" }],
      messages: [{ role: "user", content: "ping" }],
      maxTokens: 16,
    },
    connectClaude(connect()),
  );
  const sec = (r.latencyMs / 1000).toFixed(1);
  if (r.ok) {
    const served = r.message.model === model ? model : `${r.message.model} (요청 ${model})`;
    console.log(`AI 점검 성공: ${served}, ${sec}초`);
  } else {
    console.log(`AI 점검 실패: ${r.failure}${r.error ? ` (${r.error})` : ""}, ${model}, ${sec}초`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("AI 점검 실행 실패", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
