// 채점 기준 나누기 견본 실행 (구현순서 C-3). 앱이 쓸 함수(src/lib/exam-ai/rubric-split.ts)를 그대로 부른다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/rubric_split_eval.ts [--prompt rubric-split-v1] [--only <견본 이름,...>]
//
//   * 견본은 아래 SAMPLES (배점이 적힌 문장, 배점이 없는 문장, 총점만 있는 문장). 잘 나눴는지는 사람이 본다.
//   * 결과는 화면에 json으로 찍는다. 호출은 ai_calls에 purpose 'test'로 남는다. 열쇠 값은 찍지 않는다.

import { parseArgs } from "node:util";

import { callClaude } from "../src/lib/ai/claude";
import { splitRubric } from "../src/lib/exam-ai/rubric-split";
import { RUBRIC_SPLIT_PROMPTS } from "../src/lib/exam-ai/rubric-split-prompt";
import { connect, connectClaude } from "./lib/common";

type Sample = { name: string; passage: string; prompt: string; sentence: string };

const SAMPLES: Sample[] = [
  {
    name: "배점_있음",
    passage: "어느 지역 도서관이 평일 저녁 이용자가 줄자 운영 시간을 오전으로 옮겼다. 그 뒤 직장인 이용자가 더 줄었고, 학생 이용자는 늘었다.",
    prompt: "운영 시간 변경의 효과를 수업에서 배운 개념 하나로 분석하시오.",
    sentence:
      "개념의 정의를 정확히 쓰면 2점. 제시문의 두 이용자 집단 변화에 그 개념을 각각 적용하면 4점(한 집단만 적용하면 2점). 분석의 한계를 하나 이상 짚으면 2점. 개념 이름만 쓰고 설명이 없으면 정의 점수는 주지 않는다.",
  },
  {
    name: "배점_없음",
    passage: "",
    prompt: "두 입장을 비교하고 어느 쪽이 더 설득력 있는지 근거를 들어 논하시오.",
    sentence: "두 입장의 공통점과 차이점을 모두 다루는지, 자기 입장을 분명히 밝히는지, 근거가 입장을 실제로 뒷받침하는지를 본다. 반대 입장의 반론을 다루면 더 좋게 본다.",
  },
  {
    name: "총점만",
    passage: "",
    prompt: "제시된 방법의 장점과 단점을 설명하시오.",
    sentence: "총 10점. 장점 설명, 단점 설명, 둘을 견주어 결론을 내는지 본다.",
  },
];

async function main() {
  const { values } = parseArgs({ options: { prompt: { type: "string", default: RUBRIC_SPLIT_PROMPTS.at(-1)!.version }, only: { type: "string" } } });
  const prompt = RUBRIC_SPLIT_PROMPTS.find((p) => p.version === values.prompt);
  if (!prompt) throw new Error(`unknown prompt ${values.prompt} (known: ${RUBRIC_SPLIT_PROMPTS.map((p) => p.version).join(", ")})`);
  const only = values.only?.split(",").map((s) => s.trim());
  const samples = only ? SAMPLES.filter((s) => only.includes(s.name)) : SAMPLES;
  if (samples.length === 0) throw new Error(`no samples (known: ${SAMPLES.map((s) => s.name).join(", ")})`);

  const deps = connectClaude(connect());
  for (const s of samples) {
    let latencyMs = 0;
    const result = await splitRubric(
      { prompt, sentence: s.sentence, passage: s.passage, subquestionPrompt: s.prompt },
      { purpose: "test", examId: null },
      {
        call: async (req) => {
          const r = await callClaude(req, deps);
          latencyMs = r.latencyMs;
          return r;
        },
      },
    );
    console.log(JSON.stringify({ sample: s.name, prompt: prompt.version, latencyMs, sentence: s.sentence, result }, null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
