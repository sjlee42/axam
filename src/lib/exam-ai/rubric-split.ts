// 채점 기준 나누기 함수 (FRD 4절 "문항과 채점 기준"). 지시문은 rubric-split-prompt.ts.
// 앱(S1 설정 화면의 [AI로 나누기], lib/professor/rubric-split-core.ts)과 견본 스크립트(scripts/rubric_split_eval.ts)가 이 함수를 그대로 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
//   * 넣는 것: 교수가 쓴 채점 기준 문장 + 제시문 + 소문항 발문. 근거 자료 PDF는 넣지 않는다 (관련 쪽도 제안하지 않는다).
//   * 돌려주는 것: 항목(이름·설명·배점). 배점은 문장에 적혀 있을 때만, 없으면 null.
//   * 여기서는 모양만 본다. 길이·개수·배점 범위 같은 앱의 한계는 부르는 쪽(rubric-split-core)이 본다.

import type { AiCallScope, AiFailure } from "../ai/claude";
import { callStructured, guardTags, type CallFn } from "./common";
import type { ExamAiPrompt } from "./prompt";

export type RubricSplitInput = {
  /** 지시문 (rubric-split-prompt.ts). 버전이 ai_calls에 남는다. */
  prompt: ExamAiPrompt;
  /** 교수가 쓴 채점 기준 문장. */
  sentence: string;
  /** 제시문 (없으면 빈 글). */
  passage: string;
  subquestionPrompt: string;
};

export type RubricSplitItem = { name: string; description: string; points: number | null };

export type RubricSplitResult =
  /** items가 비어 있으면 AI가 나눌 기준을 찾지 못한 것이다. */
  | { outcome: "split"; items: RubricSplitItem[] }
  | { outcome: "failed"; failure: AiFailure };

export type RubricSplitDeps = { call: CallFn };

const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          points: { anyOf: [{ type: "number" }, { type: "null" }] },
        },
        required: ["name", "description", "points"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

export async function splitRubric(input: RubricSplitInput, scope: AiCallScope, deps: RubricSplitDeps): Promise<RubricSplitResult> {
  if (input.sentence.trim() === "") return { outcome: "split", items: [] };
  const result = await callStructured(deps.call, scope, {
    prompt: input.prompt,
    content: [{ type: "text", text: buildText(input) }],
    schema: SCHEMA,
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  const items = parseItems(result.value);
  return items ? { outcome: "split", items } : { outcome: "failed", failure: "api_error" };
}

function buildText(input: RubricSplitInput): string {
  return [
    "<문항>",
    `제시문:\n${guard(input.passage.trim() || "(없음)")}`,
    `발문: ${guard(input.subquestionPrompt)}`,
    "</문항>",
    "",
    "<채점_기준_문장>",
    guard(input.sentence.trim()),
    "</채점_기준_문장>",
  ].join("\n");
}

/** 교수 글이 감싸는 표시. buildText가 쓰는 표시 전부다. */
const TAGS = ["문항", "채점_기준_문장"] as const;

const guard = (text: string) => guardTags(text, TAGS);

/** 모양이 하나라도 어긋나면 null (반만 맞는 제안을 폼에 넣지 않는다). 이름은 한 줄로 잇고, 글은 앞뒤 공백을 지운다. */
function parseItems(o: Record<string, unknown>): RubricSplitItem[] | null {
  if (!Array.isArray(o.items)) return null;
  const out: RubricSplitItem[] = [];
  for (const it of o.items) {
    if (typeof it !== "object" || it === null) return null;
    const { name, description, points } = it as Record<string, unknown>;
    if (typeof name !== "string" || typeof description !== "string") return null;
    if (points !== null && (typeof points !== "number" || !Number.isFinite(points))) return null;
    const n = name.replace(/\s*\n\s*/g, " ").trim();
    const d = description.trim();
    if (!n || !d) return null;
    out.push({ name: n, description: d, points });
  }
  return out;
}
