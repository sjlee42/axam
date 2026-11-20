import { describe, expect, it, vi } from "vitest";

import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { RubricSplitItem, RubricSplitResult } from "../exam-ai/rubric-split";
import { fitLimits, splitRubricCore, type RubricSplitRepo } from "./rubric-split-core";
import { SETUP_LIMITS, type Rulebook } from "./setup-core";

const prompt: ExamAiPrompt = { version: "rs-test", text: "x", effort: "low", maxTokens: 100 };
const rules = {} as Rulebook;
const repo = (status: "draft" | "checking" | null): RubricSplitRepo => ({ findExam: async () => (status ? { status, rules } : null) });
const split = (out: RubricSplitResult) => vi.fn(async () => out);
const input = (over: Record<string, unknown> = {}) => ({ examId: 7, sentence: "정의 2점, 적용 3점", passage: "제시문", prompt: "발문", ...over });
const item = (over: Partial<RubricSplitItem> = {}): RubricSplitItem => ({ name: "정의", description: "정의를 쓴다", points: 2, ...over });

describe("splitRubricCore", () => {
  it("작성 중이면 화면의 글을 넘겨 한 번 부르고 항목을 돌려준다", async () => {
    const s = split({ outcome: "split", items: [item(), item({ name: "적용", points: null })] });
    const r = await splitRubricCore(input(), repo("draft"), { prompt, split: s });
    expect(r).toEqual({ ok: true, items: [item(), item({ name: "적용", points: null })] });
    expect(s).toHaveBeenCalledTimes(1);
    expect(s).toHaveBeenCalledWith(
      { prompt, sentence: "정의 2점, 적용 3점", passage: "제시문", subquestionPrompt: "발문" },
      { purpose: "rubric_split", examId: 7, attemptId: null },
    );
  });

  it("작성 중이 아니면 locked, 안 보이는 시험은 not_found (부르지 않는다)", async () => {
    const s = split({ outcome: "split", items: [item()] });
    expect(await splitRubricCore(input(), repo("checking"), { prompt, split: s })).toEqual({ ok: false, reason: "locked" });
    expect(await splitRubricCore(input(), repo(null), { prompt, split: s })).toEqual({ ok: false, reason: "not_found" });
    expect(s).not.toHaveBeenCalled();
  });

  it.each([
    ["시험 번호", { examId: "7" }],
    ["빈 문장", { sentence: "  " }],
    ["너무 긴 문장", { sentence: "가".repeat(SETUP_LIMITS.rubricSentence + 1) }],
    ["글이 아닌 제시문", { passage: null }],
    ["너무 긴 발문", { prompt: "가".repeat(SETUP_LIMITS.prompt + 1) }],
  ])("%s: invalid", async (_name, over) => {
    const s = split({ outcome: "split", items: [item()] });
    expect(await splitRubricCore(input(over), repo("draft"), { prompt, split: s })).toEqual({ ok: false, reason: "invalid" });
    expect(s).not.toHaveBeenCalled();
  });

  it("AI 장애와 빈 목록은 failed", async () => {
    expect(await splitRubricCore(input(), repo("draft"), { prompt, split: split({ outcome: "failed", failure: "timeout" }) })).toEqual({ ok: false, reason: "failed" });
    expect(await splitRubricCore(input(), repo("draft"), { prompt, split: split({ outcome: "split", items: [] }) })).toEqual({ ok: false, reason: "failed" });
  });
});

describe("fitLimits", () => {
  it("저장할 수 없는 배점(범위 밖, 소수 둘째 자리)은 비운다", () => {
    const points = fitLimits([item({ points: 2.5 }), item({ points: 2.25 }), item({ points: -1 }), item({ points: SETUP_LIMITS.rubricPoints.max + 1 })])?.map((i) => i.points);
    expect(points).toEqual([2.5, null, null, null]);
  });

  it("항목이 너무 많거나 이름·설명이 너무 길면 null", () => {
    expect(fitLimits(Array.from({ length: SETUP_LIMITS.rubricPerSubquestion + 1 }, () => item()))).toBeNull();
    expect(fitLimits([item({ name: "가".repeat(SETUP_LIMITS.rubricName + 1) })])).toBeNull();
    expect(fitLimits([item({ description: "가".repeat(SETUP_LIMITS.rubricDescription + 1) })])).toBeNull();
    expect(fitLimits(Array.from({ length: SETUP_LIMITS.rubricPerSubquestion }, () => item()))).toHaveLength(SETUP_LIMITS.rubricPerSubquestion);
  });
});
