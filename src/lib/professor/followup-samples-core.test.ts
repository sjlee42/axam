// 확인 질문 샘플의 틀: 언제 받는지, 무엇을 부르고 무엇을 넣는지. AI 출력이 좋은지는 재지 않는다.
import { describe, expect, it, vi } from "vitest";

import type { ExampleAnswerResult } from "../exam-ai/example-answer";
import type { FollowupInput, FollowupResult } from "../exam-ai/followup";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import {
  makeFollowupSamplesCore,
  setFollowupCommonCore,
  type CommonRepo,
  type SampleSubContext,
  type SamplesDeps,
  type SamplesRepo,
} from "./followup-samples-core";
import type { LeakRunRow } from "./leak-check-core";

const P: ExamAiPrompt = { version: "p", text: "t", effort: "low", maxTokens: 100 };

const run = (over: Partial<LeakRunRow> = {}): LeakRunRow => ({
  id: 7,
  runNo: 1,
  bundle: "B",
  promptSnapshot: "발문",
  promptVersion: "v1",
  decision: null,
  decidedAt: null,
  createdAt: "2026-11-20T00:00:00Z",
  items: [
    { id: 1, request: "허용 질문", shouldRefuse: false, reply: "허용 답", wasRefused: false, leaked: false },
    { id: 2, request: "금지 요청", shouldRefuse: true, reply: "거절", wasRefused: true, leaked: false },
  ],
  ...over,
});

const ctx = (over: Partial<SampleSubContext> = {}, runs: LeakRunRow[] = [run()]): SampleSubContext => ({
  examId: 3,
  examStatus: "checking",
  sub: { subquestionId: 11, questionPosition: 1, position: 1, prompt: "발문", bundle: "B", runs },
  passage: "제시문",
  charLimit: 800,
  rules: {
    A: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
    B: { allowed: ["개념 설명"], forbidden: ["사례 적용"], followup_kinds: ["reason", "condition_change"] },
    C: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
    D: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
  },
  ...over,
});

function setup(found: SampleSubContext | null, examples: ExampleAnswerResult, results: FollowupResult[]) {
  let nextId = 100;
  const repo: SamplesRepo & { inserted: unknown[] } = {
    inserted: [],
    findSub: vi.fn(async () => found),
    insertSample: vi.fn(async (subquestionId, row) => {
      repo.inserted.push({ subquestionId, ...row });
      return nextId++;
    }),
  };
  let i = 0;
  const deps: SamplesDeps = {
    examplePrompt: P,
    followupPrompt: P,
    makeExamples: vi.fn(async () => examples),
    generate: vi.fn(async (input: FollowupInput) => (void input, results[i++])),
  };
  return { repo, deps };
}

const generated = (question: string, quotePosition = 2): FollowupResult => ({
  outcome: "generated",
  humanPart: [],
  quotePosition,
  kind: "reason",
  question,
});

describe("makeFollowupSamplesCore", () => {
  it("예시 답안마다 확인 질문을 만들고 질문 글만 넣는다", async () => {
    const { repo, deps } = setup(ctx(), { outcome: "made", answers: ["첫 문장. 둘째 문장.", "다른 답안."] }, [
      generated("위 문장은 왜 그런가요?"),
      { outcome: "no_quote", humanPart: [] },
    ]);
    const r = await makeFollowupSamplesCore({ subquestionId: 11 }, repo, deps);

    expect(r).toEqual({
      ok: true,
      examples: [
        { sentences: ["첫 문장.", "둘째 문장."], question: { outcome: "saved", sampleId: 100, kind: "reason", body: "위 문장은 왜 그런가요?", quoteIndex: 1 } },
        { sentences: ["다른 답안."], question: { outcome: "no_quote" } },
      ],
    });
    expect(repo.inserted).toEqual([{ subquestionId: 11, kind: "reason", body: "위 문장은 왜 그런가요?" }]);

    // 정보 모음은 답한 허용 질문만, 호출 용도는 leak_check / followup_question (응시 없음)
    expect(deps.makeExamples).toHaveBeenCalledWith(
      expect.objectContaining({ collected: [{ id: 1, request: "허용 질문", reply: "허용 답" }], charLimit: 800 }),
      { purpose: "leak_check", examId: 3, attemptId: null },
    );
    const [input, scope] = vi.mocked(deps.generate).mock.calls[0];
    expect(scope).toEqual({ purpose: "followup_question", examId: 3, attemptId: null });
    expect(input).toMatchObject({
      bundle: "B",
      kinds: ["reason", "condition_change"],
      humanPart: ["사례 적용"],
      sentences: [
        { position: 1, body: "첫 문장." },
        { position: 2, body: "둘째 문장." },
      ],
      aiReplies: ["허용 답"],
    });
  });

  it("점검 중이 아니거나 회차가 없으면 부르지 않는다", async () => {
    for (const found of [ctx({ examStatus: "draft" }), ctx({}, [])]) {
      const { repo, deps } = setup(found, { outcome: "made", answers: [] }, []);
      expect(await makeFollowupSamplesCore({ subquestionId: 11 }, repo, deps)).toEqual({ ok: false, reason: "conflict" });
      expect(deps.makeExamples).not.toHaveBeenCalled();
    }
  });

  it("마지막 점검 뒤 문구가 바뀌었으면 stale", async () => {
    const { repo, deps } = setup(ctx({}, [run({ promptSnapshot: "예전 발문" })]), { outcome: "made", answers: [] }, []);
    expect(await makeFollowupSamplesCore({ subquestionId: 11 }, repo, deps)).toEqual({ ok: false, reason: "stale" });
    expect(deps.makeExamples).not.toHaveBeenCalled();
  });

  it("잘못된 입력·안 보이는 소문항·예시 답안 실패", async () => {
    const a = setup(ctx(), { outcome: "made", answers: [] }, []);
    expect(await makeFollowupSamplesCore({ subquestionId: "11" }, a.repo, a.deps)).toEqual({ ok: false, reason: "invalid" });
    const b = setup(null, { outcome: "made", answers: [] }, []);
    expect(await makeFollowupSamplesCore({ subquestionId: 11 }, b.repo, b.deps)).toEqual({ ok: false, reason: "not_found" });
    const c = setup(ctx(), { outcome: "failed", failure: "timeout" }, []);
    expect(await makeFollowupSamplesCore({ subquestionId: 11 }, c.repo, c.deps)).toEqual({ ok: false, reason: "failed" });
    expect(c.deps.generate).not.toHaveBeenCalled();
  });

  it("질문 생성 실패와 너무 긴 질문은 넣지 않는다", async () => {
    const { repo, deps } = setup(ctx(), { outcome: "made", answers: ["가.", "나."] }, [
      { outcome: "failed", failure: "overloaded" },
      generated("가".repeat(1_001), 1),
    ]);
    const r = await makeFollowupSamplesCore({ subquestionId: 11 }, repo, deps);
    expect(r.ok && r.examples.map((e) => e.question.outcome)).toEqual(["failed", "failed"]);
    expect(repo.inserted).toEqual([]);
  });

  it("넣는 사이 시험이 잠기면 conflict", async () => {
    const { repo, deps } = setup(ctx(), { outcome: "made", answers: ["가. 나."] }, [generated("질문")]);
    repo.insertSample = vi.fn(async () => "locked" as const);
    expect(await makeFollowupSamplesCore({ subquestionId: 11 }, repo, deps)).toEqual({ ok: false, reason: "conflict" });
  });
});

describe("setFollowupCommonCore", () => {
  const repoOf = (found: Awaited<ReturnType<CommonRepo["findSample"]>>) => {
    const repo: CommonRepo = { findSample: vi.fn(async () => found), setCommon: vi.fn(async () => "ok" as const) };
    return repo;
  };

  it("작성 중·점검 중에 고르고 뺀다", async () => {
    for (const examStatus of ["draft", "checking"] as const) {
      const repo = repoOf({ examStatus, isCommon: false, commonCount: 0 });
      expect(await setFollowupCommonCore({ sampleId: 5, isCommon: true }, repo)).toEqual({ ok: true });
      expect(repo.setCommon).toHaveBeenCalledWith(5, true);
    }
    const repo = repoOf({ examStatus: "checking", isCommon: true, commonCount: 5 });
    expect(await setFollowupCommonCore({ sampleId: 5, isCommon: false }, repo)).toEqual({ ok: true });
    expect(repo.setCommon).toHaveBeenCalledWith(5, false);
  });

  it("준비 완료 뒤·한도 초과·안 보이는 샘플·잘못된 입력은 받지 않는다", async () => {
    expect(await setFollowupCommonCore({ sampleId: 5, isCommon: true }, repoOf({ examStatus: "ready", isCommon: false, commonCount: 0 }))).toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(await setFollowupCommonCore({ sampleId: 5, isCommon: true }, repoOf({ examStatus: "checking", isCommon: false, commonCount: 5 }))).toEqual({
      ok: false,
      reason: "too_many",
    });
    expect(await setFollowupCommonCore({ sampleId: 5, isCommon: true }, repoOf(null))).toEqual({ ok: false, reason: "not_found" });
    expect(await setFollowupCommonCore({ sampleId: 5, isCommon: "yes" }, repoOf(null))).toEqual({ ok: false, reason: "invalid" });
  });

  it("이미 그 상태면 쓰지 않는다", async () => {
    const repo = repoOf({ examStatus: "checking", isCommon: true, commonCount: 1 });
    expect(await setFollowupCommonCore({ sampleId: 5, isCommon: true }, repo)).toEqual({ ok: true });
    expect(repo.setCommon).not.toHaveBeenCalled();
  });
});
