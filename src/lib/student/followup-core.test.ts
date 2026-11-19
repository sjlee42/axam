// B-5 확인 질문: 준비(소문항마다 동시에 만들기 → 실패하면 공통 질문 → 다 되면 10분 시작)와 확인 답 자동 저장.
import { describe, expect, it, vi } from "vitest";

import type { AiCallScope } from "../ai/claude";
import type { FollowupInput, FollowupResult } from "../exam-ai/followup";
import type { BundleRules } from "../exam-ai/judge";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import { DEADLINE_GRACE_SECONDS, FOLLOWUP_MINUTES } from "../rules";
import {
  MAX_FOLLOWUP_CHARS,
  prepareFollowupCore,
  saveFollowupAnswerCore,
  type FollowupAnswerContext,
  type FollowupRepo,
  type FollowupWriteRepo,
} from "./followup-core";
import type { StudentSession } from "./session-core";

const PROMPT: ExamAiPrompt = { version: "f-1", text: "지시문", effort: "low", maxTokens: 700 };
const START = new Date("2026-11-19T11:01:00Z");
const END = new Date(START.getTime() + FOLLOWUP_MINUTES * 60_000);

function session(over: Partial<StudentSession> = {}): StudentSession {
  return {
    attemptId: 1,
    examId: 10,
    sessionNo: 1,
    pseudonym: "DEV-01",
    status: "followup",
    language: "en",
    startedAt: new Date("2026-11-19T10:00:00Z"),
    followupStartedAt: null,
    deadline: null,
    ...over,
  };
}

const RULES = {
  A: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
  B: { allowed: ["개념 설명"], forbidden: ["이론을 사례에 적용하기"], followup_kinds: ["reason", "condition_change"] },
  C: { allowed: [], forbidden: ["고쳐 쓰기"], followup_kinds: ["reason"] },
  D: { allowed: [], forbidden: ["입장 정해 주기"], followup_kinds: ["reason"] },
} as Record<"A" | "B" | "C" | "D", BundleRules>;

function answer(over: Partial<FollowupAnswerContext> = {}): FollowupAnswerContext {
  return {
    answerId: 21,
    bundle: "B",
    passage: "제시문",
    subquestionPrompt: "발문",
    sentences: [
      { id: 301, position: 1, body: "개념 문장.", isHumanPart: null },
      { id: 302, position: 2, body: "적용 문장.", isHumanPart: null },
    ],
    aiReplies: ["AI 답"],
    hasQuestion: false,
    common: { sampleId: 9, kind: "reason", body: "Common question" },
    ...over,
  };
}

const GENERATED: FollowupResult = {
  outcome: "generated",
  humanPart: [
    { position: 1, isHumanPart: false },
    { position: 2, isHumanPart: true },
  ],
  quotePosition: 2,
  kind: "condition_change",
  question: "What if the bonus doubled?",
};

function setup(opts: { answers?: FollowupAnswerContext[]; generate?: (input: FollowupInput) => FollowupResult; stored?: (id: number, v: boolean) => boolean } = {}) {
  const log: string[] = [];
  const questions: Parameters<FollowupRepo["insertQuestion"]>[0][] = [];
  const marks: Parameters<FollowupRepo["markHumanParts"]>[0][] = [];
  const repo: FollowupRepo = {
    async loadPrepareContext(attemptId, examId, language) {
      log.push(`load:${attemptId}:${examId}:${language}`);
      return { rules: RULES, answers: opts.answers ?? [answer()] };
    },
    async markHumanParts(rows) {
      log.push("mark");
      marks.push(rows);
      return new Map(rows.map((r) => [r.sentenceId, opts.stored ? opts.stored(r.sentenceId, r.isHumanPart) : r.isHumanPart]));
    },
    async insertQuestion(row) {
      log.push(`question:${row.answerId}`);
      questions.push(row);
      return "ok";
    },
    async startFollowup(attemptId) {
      log.push(`start:${attemptId}`);
    },
  };
  const generate = vi.fn(async (input: FollowupInput, scope: AiCallScope) => {
    void scope;
    return opts.generate ? opts.generate(input) : GENERATED;
  });
  const splitAnswers = vi.fn(async () => {
    log.push("split");
  });
  const finish = vi.fn(async () => {
    log.push("finish");
  });
  return { repo, log, questions, marks, generate, deps: { repo, generate, prompt: PROMPT, splitAnswers, finish } };
}

describe("확인 질문 준비", () => {
  it("답안 문장을 먼저 나누고, 소문항마다 만들어 사람의 몫 표시·질문을 남기고, 다 되면 10분을 시작한다", async () => {
    const { deps, log, questions, marks, generate } = setup();
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: true });
    expect(log).toEqual(["split", "load:1:10:en", "mark", "question:21", "start:1"]);
    expect(generate.mock.calls[0][0]).toMatchObject({
      prompt: PROMPT,
      bundle: "B",
      kinds: ["reason", "condition_change"],
      humanPart: ["이론을 사례에 적용하기"],
      passage: "제시문",
      subquestionPrompt: "발문",
      language: "en",
      sentences: [
        { position: 1, body: "개념 문장." },
        { position: 2, body: "적용 문장." },
      ],
      aiReplies: ["AI 답"],
    });
    expect(generate.mock.calls[0][1]).toEqual({ purpose: "followup_question", examId: 10, attemptId: 1 });
    expect(marks[0]).toEqual([
      { sentenceId: 301, isHumanPart: false },
      { sentenceId: 302, isHumanPart: true },
    ]);
    // 인용 문장은 번호로 남긴다 (글은 화면이 문장 표에서 그대로 보여 준다)
    expect(questions[0]).toEqual({ answerId: 21, kind: "condition_change", body: "What if the bonus doubled?", sentenceId: 302, sampleId: null });
  });

  it("소문항마다 동시에 만든다 (차례로 부르면 학생이 소문항 수 × 응답 시간만큼 기다린다)", async () => {
    let running = 0;
    let peak = 0;
    const { deps } = setup({ answers: [answer({ answerId: 21 }), answer({ answerId: 22 }), answer({ answerId: 23 })] });
    deps.generate = vi.fn(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return GENERATED;
    });
    await prepareFollowupCore(session(), deps);
    expect(peak).toBe(3);
  });

  it.each([
    ["생성 실패", { outcome: "failed", failure: "timeout" } as FollowupResult],
    ["인용할 사람의 몫 문장 없음", { outcome: "no_quote", humanPart: [{ position: 1, isHumanPart: false }, { position: 2, isHumanPart: false }] } as FollowupResult],
  ])("%s면 교수가 골라 둔 공통 질문(응시 언어 글)을 낸다", async (_name, result) => {
    const { deps, questions } = setup({ generate: () => result });
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: true });
    expect(questions[0]).toEqual({ answerId: 21, kind: "reason", body: "Common question", sentenceId: null, sampleId: 9 });
  });

  it("인용할 문장이 없을 때도 사람의 몫 표시는 남긴다 (하이라이트가 같은 값을 쓴다)", async () => {
    const humanPart = [{ position: 1, isHumanPart: false }, { position: 2, isHumanPart: false }];
    const { deps, marks } = setup({ generate: () => ({ outcome: "no_quote", humanPart }) });
    await prepareFollowupCore(session(), deps);
    expect(marks[0]).toEqual([
      { sentenceId: 301, isHumanPart: false },
      { sentenceId: 302, isHumanPart: false },
    ]);
  });

  it("인용할 문장이 없다는 정상 응답 + 공통 질문 없음: 그 칸은 넘어가고 10분을 시작한다", async () => {
    const humanPart = [{ position: 1, isHumanPart: false }, { position: 2, isHumanPart: false }];
    const { deps, log, questions } = setup({ answers: [answer({ common: null })], generate: () => ({ outcome: "no_quote", humanPart }) });
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: true });
    expect(questions).toEqual([]);
    expect(log.slice(-2)).toEqual(["start:1", "finish"]); // 낼 질문이 하나도 없으니 바로 끝낸다
  });

  it("같은 순간 다른 요청이 표시를 다르게 적었고 공통 질문도 없으면 그 칸은 넘어간다 (표시는 고정이라 다시 불러도 같다)", async () => {
    const { deps, log, questions } = setup({ answers: [answer({ common: null }), answer({ answerId: 22 })], stored: (id, v) => (id === 302 ? false : v) });
    // 21은 공통 질문이 없어 넘어가고, 22는 공통 질문을 낸다
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: true });
    expect(questions.map((q) => [q.answerId, q.sampleId])).toEqual([[22, 9]]);
    expect(log).toContain("start:1");
  });

  it("생성이 실패했는데 공통 질문도 없으면 10분을 시작하지 않는다 (다시 부르면 다시 만든다, FRD 8절)", async () => {
    const { deps, log } = setup({ answers: [answer({ common: null })], generate: () => ({ outcome: "failed", failure: "overloaded" }) });
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: false });
    expect(log).not.toContain("start:1");
  });

  it("다른 소문항이 이미 만들어졌으면 그 칸은 다시 만들지 않는다", async () => {
    const { deps, generate, questions } = setup({ answers: [answer({ answerId: 21, hasQuestion: true }), answer({ answerId: 22 })] });
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: true });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(questions.map((q) => q.answerId)).toEqual([22]);
  });

  it("이미 사람의 몫 표시가 있는 문장은 다시 적지 않는다 (한 번 적히면 고정)", async () => {
    const sentences = [
      { id: 301, position: 1, body: "개념 문장.", isHumanPart: false },
      { id: 302, position: 2, body: "적용 문장.", isHumanPart: null },
    ];
    const { deps, marks } = setup({ answers: [answer({ sentences })] });
    await prepareFollowupCore(session(), deps);
    expect(marks[0]).toEqual([{ sentenceId: 302, isHumanPart: true }]);
  });

  it("같은 순간 다른 요청이 먼저 표시를 적어 인용 문장이 사람의 몫이 아니게 됐으면 공통 질문으로", async () => {
    const { deps, questions } = setup({ stored: (id, v) => (id === 302 ? false : v) });
    await prepareFollowupCore(session(), deps);
    expect(questions[0]).toMatchObject({ sentenceId: null, sampleId: 9 });
  });

  it("빈 답안: 공통 질문이 있으면 내고, 없으면 그 소문항은 확인 질문 없이 넘어간다 (데이터구조 '빈 답안')", async () => {
    const { deps, questions, generate } = setup({
      answers: [answer({ answerId: 21, sentences: [] }), answer({ answerId: 22, sentences: [], common: null }), answer({ answerId: 23 })],
      generate: () => GENERATED,
    });
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: true });
    expect(questions.map((q) => [q.answerId, q.sampleId])).toEqual([
      [21, 9],
      [23, null],
    ]);
    expect(generate).toHaveBeenCalledTimes(1); // 빈 답안은 부르지 않는다
  });

  it("낼 확인 질문이 하나도 없으면(모두 빈 답안, 공통 질문 없음) 10분을 시작하고 바로 확인 질문을 끝낸다", async () => {
    const { deps, log } = setup({ answers: [answer({ sentences: [], common: null })] });
    expect(await prepareFollowupCore(session(), deps)).toEqual({ ok: true, ready: true });
    expect(log.slice(-2)).toEqual(["start:1", "finish"]);
  });

  it("A 묶음·묶음 없음 소문항도 만든다 (사람의 몫은 생성 함수가 '답이 되는 것 전부'로 채운다)", async () => {
    const { deps, generate } = setup({ answers: [answer({ bundle: "A" }), answer({ answerId: 22, bundle: null })] });
    await prepareFollowupCore(session(), deps);
    expect(generate.mock.calls.map((c) => [c[0].bundle, c[0].kinds])).toEqual([
      ["A", ["reason"]],
      [null, ["reason"]],
    ]);
  });

  it("이미 10분이 시작됐으면 아무것도 하지 않는다", async () => {
    const { deps, log } = setup();
    expect(await prepareFollowupCore(session({ followupStartedAt: START }), deps)).toEqual({ ok: true, ready: true });
    expect(log).toEqual([]);
  });

  it.each([["translation_check"], ["completed"]] as const)("확인 질문이 끝난 응시(%s)는 준비된 것으로 본다", async (status) => {
    const { deps, log } = setup();
    expect(await prepareFollowupCore(session({ status }), deps)).toEqual({ ok: true, ready: true });
    expect(log).toEqual([]);
  });

  it.each([["entered"], ["in_progress"]] as const)("%s에서는 준비하지 않는다", async (status) => {
    const { deps, log } = setup();
    expect(await prepareFollowupCore(session({ status }), deps)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });
});

function writeRepo(opts: { found?: { answerId: number; hasQuestion: boolean; latestBody: string | null } | null; insert?: "ok" | "past_deadline" | "wrong_stage" } = {}) {
  const log: string[] = [];
  const repo: FollowupWriteRepo = {
    async findFollowupAnswer(attemptId, subquestionId) {
      log.push(`find:${attemptId}:${subquestionId}`);
      return opts.found === undefined ? { answerId: 21, hasQuestion: true, latestBody: "앞 글" } : opts.found;
    },
    async insertFollowupRevision(answerId, body, pasted) {
      log.push(`insert:${answerId}:${body}:${pasted}`);
      return opts.insert ?? "ok";
    },
  };
  return { repo, log };
}

describe("확인 답 자동 저장", () => {
  const started = session({ followupStartedAt: START });
  const input = { subquestionId: 5, body: "확인 답", pasted: false };

  it("확인 답변 줄 하나를 쌓는다", async () => {
    const { repo, log } = writeRepo();
    expect(await saveFollowupAnswerCore(started, input, START, repo)).toEqual({ ok: true });
    expect(log).toEqual(["find:1:5", "insert:21:확인 답:false"]);
  });

  it("글이 그대로면(붙여넣기 아님) 줄을 쌓지 않는다", async () => {
    const { repo, log } = writeRepo();
    expect(await saveFollowupAnswerCore(started, { ...input, body: "앞 글" }, START, repo)).toEqual({ ok: true });
    expect(log).toEqual(["find:1:5"]);
  });

  it("10분 + 여유 15초를 넘기면 받지 않는다 (DB도 막는다)", async () => {
    const { repo, log } = writeRepo();
    const late = new Date(END.getTime() + (DEADLINE_GRACE_SECONDS + 1) * 1000);
    expect(await saveFollowupAnswerCore(started, input, late, repo)).toEqual({ ok: false, reason: "past_deadline" });
    expect(log).toEqual([]);
  });

  it("10분이 시작되기 전(확인 질문 준비 중)에는 받지 않는다", async () => {
    const { repo } = writeRepo();
    expect(await saveFollowupAnswerCore(session(), input, START, repo)).toEqual({ ok: false, reason: "wrong_stage" });
  });

  it.each([["in_progress"], ["completed"]] as const)("%s에서는 받지 않는다", async (status) => {
    const { repo } = writeRepo();
    expect(await saveFollowupAnswerCore(session({ status, followupStartedAt: START }), input, START, repo)).toEqual({ ok: false, reason: "wrong_stage" });
  });

  it("확인 질문이 없는 칸(빈 답안이 넘어간 칸)이나 다른 시험의 소문항이면 받지 않는다", async () => {
    expect(await saveFollowupAnswerCore(started, input, START, writeRepo({ found: { answerId: 21, hasQuestion: false, latestBody: null } }).repo)).toEqual({
      ok: false,
      reason: "unknown_subquestion",
    });
    expect(await saveFollowupAnswerCore(started, input, START, writeRepo({ found: null }).repo)).toEqual({ ok: false, reason: "unknown_subquestion" });
  });

  it("DB가 막은 이유를 그대로 돌려준다", async () => {
    expect(await saveFollowupAnswerCore(started, input, START, writeRepo({ insert: "past_deadline" }).repo)).toEqual({ ok: false, reason: "past_deadline" });
  });

  it.each([
    [{ subquestionId: 0, body: "x", pasted: false }],
    [{ subquestionId: 5, body: 3, pasted: false }],
    [{ subquestionId: 5, body: "x", pasted: "no" }],
    [{ subquestionId: 5, body: "가".repeat(MAX_FOLLOWUP_CHARS + 1), pasted: false }],
    [null],
  ])("모양이 틀린 요청은 받지 않는다 (%#)", async (bad) => {
    const { repo, log } = writeRepo();
    expect(await saveFollowupAnswerCore(started, bad as never, START, repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(log).toEqual([]);
  });
});
