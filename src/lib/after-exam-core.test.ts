import { describe, expect, it } from "vitest";

import { processAttemptCore, type AfterExamAnswer, type AfterExamAttempt, type AfterExamDeps, type AfterExamRepo } from "./after-exam-core";
import type { ClassifyInput, ClassifyResult } from "./exam-ai/highlight";
import type { BundleRules } from "./exam-ai/judge";
import type { ExamAiPrompt } from "./exam-ai/prompt";
import type { VerdictInput, VerdictResult } from "./exam-ai/verdict";

const p = (version: string): ExamAiPrompt => ({ version, text: "x", effort: "low", maxTokens: 100 });
const rule = (forbidden: string[]): BundleRules => ({ allowed: [], forbidden, followup_kinds: ["reason"] });
const rules = { A: rule([]), B: rule(["적용"]), C: rule(["판단"]), D: rule([]) };

const AI_REPLY = "기대 이론은 노력이 성과로, 성과가 보상으로 이어진다는 믿음을 본다.";

// 칸 1: 문장 둘(첫 문장은 AI 답변을 거의 그대로 옮김, 사람의 몫 표시가 비어 있음), 인용 질문 하나, 기준 항목 둘
// 칸 2: 빈 답안, 공통 질문 하나 (확인 답 없음)
const answers = (over: Partial<Record<1 | 2, Partial<AfterExamAnswer>>> = {}): AfterExamAnswer[] => [
  {
    answerId: 1,
    bundle: "B",
    passage: "제시문",
    subquestionPrompt: "발문 1",
    sentences: [
      { id: 11, position: 1, body: "기대 이론은 노력이 성과로, 성과가 보상으로 이어진다는 믿음을 본다", isHumanPart: null },
      { id: 12, position: 2, body: "이 회사의 인상안은 수단성을 높인다.", isHumanPart: true },
    ],
    aiReplies: [{ turnId: 91, reply: AI_REPLY }],
    rubric: [
      { id: 501, position: 1, name: "이론", description: "이론 고르기" },
      { id: 502, position: 2, name: "평가", description: "인상안 평가" },
    ],
    highlighted: false,
    question: { id: 71, kind: "reason", body: "왜 그런가?", quoteSentenceId: 12, judged: false },
    reply: "보상이 성과에 연결되기 때문이다.",
    ...over[1],
  },
  {
    answerId: 2,
    bundle: "A",
    passage: "제시문",
    subquestionPrompt: "발문 2",
    sentences: [],
    aiReplies: [],
    rubric: [{ id: 601, position: 1, name: "정의", description: "정의 쓰기" }],
    highlighted: false,
    question: { id: 72, kind: "reason", body: "공통 질문", quoteSentenceId: null, judged: false },
    reply: "",
    ...over[2],
  },
];

const fakeRepo = (attempt: Partial<AfterExamAttempt> = {}) => {
  const verdicts: { questionId: number; verdict: string; reason: string }[] = [];
  const marks: { sentenceId: number; isHumanPart: boolean }[] = [];
  const saved: { answerId: number; rubric: unknown[]; copies: unknown[] }[] = [];
  const repo: AfterExamRepo = {
    load: async (id) => (id === 7 ? { examId: 3, status: "completed", language: "ko", rules, answers: answers(), ...attempt } : null),
    insertVerdict: async (row) => {
      verdicts.push(row);
    },
    markHumanParts: async (rows) => {
      marks.push(...rows);
    },
    saveHighlights: async (answerId, rubric, copies) => {
      saved.push({ answerId, rubric, copies });
    },
  };
  return { repo, verdicts, marks, saved };
};

const fakeDeps = (o: { judgeFails?: number; classifyFails?: number } = {}) => {
  const calls = { judge: [] as VerdictInput[], classify: [] as ClassifyInput[] };
  let judgeFails = o.judgeFails ?? 0;
  let classifyFails = o.classifyFails ?? 0;
  const deps: AfterExamDeps = {
    prompts: { verdict: p("v"), highlight: p("h") },
    judge: async (input): Promise<VerdictResult> => {
      calls.judge.push(input);
      if (judgeFails-- > 0) return { outcome: "failed", failure: "overloaded" };
      return input.reply.trim() === "" ? { outcome: "judged", verdict: "no_answer", reason: "비어 있다." } : { outcome: "judged", verdict: "match", reason: "같은 생각이다." };
    },
    classify: async (input): Promise<ClassifyResult> => {
      calls.classify.push(input);
      if (classifyFails-- > 0) return { outcome: "failed", failure: "timeout" };
      return {
        outcome: "classified",
        sentences: input.sentences.map((s) => ({ position: s.position, rubricItems: s.position === 1 ? [1] : [1, 2], isHumanPart: s.position === 2 })),
      };
    },
  };
  return { deps, calls };
};

describe("processAttemptCore", () => {
  it("판정은 질문마다 한 줄, 하이라이트는 칸마다 한 번에 (기준 항목은 번호 → id, 옮긴 문장은 AI 대화 id)", async () => {
    const { repo, verdicts, marks, saved } = fakeRepo();
    const { deps, calls } = fakeDeps();
    const r = await processAttemptCore(7, repo, deps);

    expect(r).toEqual({ ok: true, verdicts: { done: 2, skipped: 0, failed: 0 }, highlights: { done: 2, skipped: 0, failed: 0 } });
    expect(verdicts.sort((a, b) => a.questionId - b.questionId)).toEqual([
      { questionId: 71, verdict: "match", reason: "같은 생각이다." },
      { questionId: 72, verdict: "no_answer", reason: "비어 있다." },
    ]);
    // 인용 문장은 sentence id가 아니라 문장 번호로 넘긴다. 공통 질문은 null
    const q71 = calls.judge.find((c) => c.question === "왜 그런가?")!;
    expect(q71.quotePosition).toBe(2);
    expect(q71.language).toBe("ko");
    expect(calls.judge.find((c) => c.question === "공통 질문")!.quotePosition).toBeNull();

    // 빈 답안은 Claude를 부르지 않고 "만듦"으로 남긴다
    expect(calls.classify).toHaveLength(1);
    expect(calls.classify[0].humanPart).toEqual(["적용"]);
    expect(saved.find((s) => s.answerId === 2)).toEqual({ answerId: 2, rubric: [], copies: [] });
    expect(saved.find((s) => s.answerId === 1)).toEqual({
      answerId: 1,
      rubric: [
        { sentenceId: 11, rubricItemId: 501 },
        { sentenceId: 12, rubricItemId: 501 },
        { sentenceId: 12, rubricItemId: 502 },
      ],
      copies: [{ sentenceId: 11, aiTurnId: 91 }],
    });
    // 사람의 몫 표시는 비어 있던 문장만 채운다
    expect(marks).toEqual([{ sentenceId: 11, isHumanPart: false }]);
  });

  it("이미 판정한 질문과 이미 만든 칸은 건너뛴다", async () => {
    const done = answers({ 1: { highlighted: true, question: { id: 71, kind: "reason", body: "q", quoteSentenceId: 12, judged: true } }, 2: { highlighted: true, question: { id: 72, kind: "reason", body: "q", quoteSentenceId: null, judged: true } } });
    const { repo, verdicts, saved } = fakeRepo({ answers: done });
    const { deps, calls } = fakeDeps();
    const r = await processAttemptCore(7, repo, deps);
    expect(r).toEqual({ ok: true, verdicts: { done: 0, skipped: 2, failed: 0 }, highlights: { done: 0, skipped: 2, failed: 0 } });
    expect(calls.judge).toHaveLength(0);
    expect(calls.classify).toHaveLength(0);
    expect(verdicts).toHaveLength(0);
    expect(saved).toHaveLength(0);
  });

  it("AI 장애는 두 번까지 부르고, 그래도 실패하면 아무것도 적지 않는다 (다시 돌리면 그것만 다시)", async () => {
    const once = fakeDeps({ judgeFails: 1, classifyFails: 1 });
    const a = fakeRepo({ answers: answers({ 2: { question: null } }) });
    expect(await processAttemptCore(7, a.repo, once.deps)).toEqual({ ok: true, verdicts: { done: 1, skipped: 0, failed: 0 }, highlights: { done: 2, skipped: 0, failed: 0 } });
    expect(once.calls.judge).toHaveLength(2);
    expect(once.calls.classify).toHaveLength(2);

    const always = fakeDeps({ judgeFails: 9, classifyFails: 9 });
    const b = fakeRepo({ answers: answers({ 2: { question: null } }) });
    expect(await processAttemptCore(7, b.repo, always.deps)).toEqual({ ok: true, verdicts: { done: 0, skipped: 0, failed: 1 }, highlights: { done: 1, skipped: 0, failed: 1 } });
    expect(b.verdicts).toHaveLength(0);
    expect(b.marks).toHaveLength(0);
    expect(b.saved.map((s) => s.answerId)).toEqual([2]); // 빈 칸은 Claude 없이 끝난다
  });

  it("인용 문장이 그 칸의 답안 문장에 없으면 판정하지 않고 실패로 센다", async () => {
    const { repo, verdicts } = fakeRepo({ answers: answers({ 1: { question: { id: 71, kind: "reason", body: "q", quoteSentenceId: 999, judged: false } }, 2: { question: null } }) });
    const { deps, calls } = fakeDeps();
    const r = await processAttemptCore(7, repo, deps);
    expect(r.ok && r.verdicts).toEqual({ done: 0, skipped: 0, failed: 1 });
    expect(calls.judge).toHaveLength(0);
    expect(verdicts).toHaveLength(0);
  });

  it("완료되지 않은 응시와 없는 응시는 하지 않는다", async () => {
    const { deps, calls } = fakeDeps();
    expect(await processAttemptCore(7, fakeRepo({ status: "translation_check" }).repo, deps)).toEqual({ ok: false, reason: "not_completed" });
    expect(await processAttemptCore(8, fakeRepo().repo, deps)).toEqual({ ok: false, reason: "not_found" });
    expect(calls.judge).toHaveLength(0);
    expect(calls.classify).toHaveLength(0);
  });

  it("묶음 A는 사람의 몫 목록을 넘기지 않는다 (지시문이 '답이 되는 것 전부'로 다룬다)", async () => {
    const { repo } = fakeRepo({ answers: answers({ 1: { bundle: "A" }, 2: { question: null } }) });
    const { deps, calls } = fakeDeps();
    await processAttemptCore(7, repo, deps);
    expect(calls.classify[0].humanPart).toEqual([]);
  });
});
