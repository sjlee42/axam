// 확인 질문 (11.25부터 시험 전체 3회, 회차마다 5분): 준비(회차 진행·공통 질문 대체·끝내기), 확인 답 자동 저장, 회차 내기(버튼·시간 끝).
import { describe, expect, it, vi } from "vitest";

import type { AiCallScope } from "../ai/claude";
import type { FollowupRoundInput, FollowupRoundResult } from "../exam-ai/followup-round";
import type { FollowupRoundPrompts } from "../exam-ai/followup-round-prompt";
import type { BundleRules } from "../exam-ai/judge";
import { DEADLINE_GRACE_SECONDS, FOLLOWUP_ROUND_MINUTES } from "../rules";
import {
  MAX_FOLLOWUP_CHARS,
  prepareFollowupCore,
  saveFollowupAnswerCore,
  submitFollowupRoundCore,
  type FollowupRepo,
  type FollowupWriteRepo,
  type RoundRow,
  type RoundSubContext,
} from "./followup-core";
import type { StudentSession } from "./session-core";

const PROMPTS: FollowupRoundPrompts = {
  first: { version: "first-1", text: "1회차", effort: "low", maxTokens: 700 },
  next: { version: "next-1", text: "다음 회차", effort: "low", maxTokens: 700 },
};
const START = new Date("2026-11-19T11:01:00Z");
const ROUND_AT = new Date("2026-11-19T11:02:00Z");
const ROUND_END = new Date(ROUND_AT.getTime() + FOLLOWUP_ROUND_MINUTES * 60_000);
const AFTER_GRACE = new Date(ROUND_END.getTime() + (DEADLINE_GRACE_SECONDS + 1) * 1000);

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

// 시험 순서: 1(가) 묶음 A (AI 꺼짐) → 1(나) 묶음 B (AI 켬). 문장 번호는 시험 전체에서 이어 붙인다: 1 | 2, 3
function subs(over: { a?: Partial<RoundSubContext>; b?: Partial<RoundSubContext> } = {}): RoundSubContext[] {
  return [
    {
      answerId: 22,
      subquestionId: 202,
      questionPosition: 1,
      position: 2,
      bundle: "B",
      passage: "제시문",
      prompt: "1(나) 발문",
      rubric: [{ name: "적용", description: "이론을 사례에 적용" }],
      sentences: [
        { id: 302, position: 2, body: "적용 문장.", isHumanPart: null },
        { id: 301, position: 1, body: "개념 문장.", isHumanPart: false },
      ],
      aiTurns: [{ question: "기대 이론이 뭐야?", reply: "AI 답" }],
      commons: [{ sampleId: 9, kind: "reason", body: "Common B" }],
      ...over.b,
    },
    {
      answerId: 21,
      subquestionId: 201,
      questionPosition: 1,
      position: 1,
      bundle: "A",
      passage: "제시문",
      prompt: "1(가) 발문",
      rubric: [{ name: "정의", description: "정의 쓰기" }],
      sentences: [{ id: 300, position: 1, body: "정의 문장.", isHumanPart: null }],
      aiTurns: [],
      commons: [{ sampleId: 8, kind: "reason", body: "Common A" }],
      ...over.a,
    },
  ];
}

const row = (round: number, over: Partial<RoundRow> = {}): RoundRow => ({
  id: 100 + round,
  round,
  answerId: 22,
  sentenceId: 302,
  sampleId: null,
  kind: "reason",
  body: `질문 ${round}`,
  createdAt: ROUND_AT,
  submitted: true,
  reply: `답 ${round}`,
  ...over,
});

function fakeRepo(opts: { subs?: RoundSubContext[]; rounds?: RoundRow[]; stored?: Map<number, boolean> } = {}) {
  const log: string[] = [];
  const inserted: Parameters<FollowupRepo["insertRound"]>[0][] = [];
  const marked: { sentenceId: number; isHumanPart: boolean }[][] = [];
  const rounds = (opts.rounds ?? []).map((r) => ({ ...r }));
  const repo: FollowupRepo = {
    async loadRoundContext(attemptId, examId, language) {
      log.push(`load#${attemptId}:${examId}:${language}`);
      return { rules: RULES, subs: opts.subs ?? subs(), rounds: rounds.map((r) => ({ ...r })) };
    },
    async markHumanParts(rows) {
      marked.push(rows);
      return opts.stored ?? new Map(rows.map((r) => [r.sentenceId, r.isHumanPart]));
    },
    async insertRound(r) {
      log.push(`insertRound#${r.round}`);
      inserted.push(r);
      return "ok";
    },
    async submitRound(id) {
      log.push(`submitRound#${id}`);
      return "ok";
    },
    async startFollowup(id) {
      log.push(`startFollowup#${id}`);
    },
  };
  return { repo, log, inserted, marked };
}

const generated = (over: Partial<Extract<FollowupRoundResult, { outcome: "generated" }>> = {}): FollowupRoundResult => ({
  outcome: "generated",
  // 아직 표시가 없는 문장 1(300)과 3(302)만 표시한다
  marks: [
    { no: 1, isHumanPart: false },
    { no: 3, isHumanPart: true },
  ],
  quoteNo: 3,
  kind: "condition_change",
  question: "What if the condition changed?",
  focus: null,
  ...over,
});

function deps(repo: FollowupRepo, result: FollowupRoundResult = generated(), now = ROUND_AT) {
  const generate = vi.fn(async (input: FollowupRoundInput, scope: AiCallScope) => (void input, void scope, result));
  const finish = vi.fn(async () => {});
  const splitAnswers = vi.fn(async () => {});
  return { deps: { repo, generate, prompts: PROMPTS, splitAnswers, finish, now: () => now }, generate, finish, splitAnswers };
}

describe("확인 질문 준비 — 회차 진행", () => {
  it("1회차: 시험 전체를 시험 순서로 넘기고(문장 번호 이어 붙임), 사람의 몫 표시를 적고, 인용 문장으로 질문을 넣고 시작 시각을 적는다", async () => {
    const { repo, log, inserted, marked } = fakeRepo();
    const d = deps(repo);
    expect(await prepareFollowupCore(session(), d.deps)).toEqual({ ok: true, ready: true });

    expect(d.splitAnswers).toHaveBeenCalledOnce();
    const [input, scope] = d.generate.mock.calls[0];
    expect(scope).toEqual({ purpose: "followup_question", examId: 10, attemptId: 1 });
    expect(input.round).toBe(1);
    expect(input.prompts).toBe(PROMPTS);
    expect(input.language).toBe("en");
    expect(input.previous).toEqual([]);
    expect(input.subquestions.map((s) => ({ no: s.no, bundle: s.bundle, humanPart: s.humanPart, sentences: s.sentences.map((x) => x.no) }))).toEqual([
      { no: 1, bundle: "A", humanPart: [], sentences: [1] },
      { no: 2, bundle: "B", humanPart: ["이론을 사례에 적용하기"], sentences: [2, 3] },
    ]);
    expect(input.subquestions[1].aiTurns).toEqual([{ question: "기대 이론이 뭐야?", reply: "AI 답" }]);

    expect(marked).toEqual([
      [
        { sentenceId: 300, isHumanPart: false },
        { sentenceId: 302, isHumanPart: true },
      ],
    ]);
    expect(inserted).toEqual([{ attemptId: 1, round: 1, answerId: 22, kind: "condition_change", body: "What if the condition changed?", sentenceId: 302, sampleId: null }]);
    expect(log.slice(-2)).toEqual(["insertRound#1", "startFollowup#1"]);
  });

  it("열린 회차가 아직 5분 + 여유 안이면 할 일 없음 (질문을 새로 만들지 않는다)", async () => {
    const { repo, log } = fakeRepo({ rounds: [row(1, { submitted: false })] });
    const d = deps(repo, generated(), new Date(ROUND_END.getTime() + DEADLINE_GRACE_SECONDS * 1000));
    expect(await prepareFollowupCore(session({ followupStartedAt: START }), d.deps)).toEqual({ ok: true, ready: true });
    expect(d.generate).not.toHaveBeenCalled();
    expect(log).not.toContainEqual(expect.stringContaining("submitRound"));
  });

  it("열린 회차의 5분 + 여유가 지났으면 서버가 내고, 앞 회차 문답을 넘겨 2회차를 만든다 (시작 시각은 다시 적지 않는다)", async () => {
    const { repo, log, inserted } = fakeRepo({ rounds: [row(1, { submitted: false })] });
    const d = deps(repo, generated({ focus: "probe" }), AFTER_GRACE);
    expect(await prepareFollowupCore(session({ followupStartedAt: START }), d.deps)).toEqual({ ok: true, ready: true });
    expect(log).toContain("submitRound#101");
    const input = d.generate.mock.calls[0][0];
    expect(input.round).toBe(2);
    expect(input.previous).toEqual([{ round: 1, quoteNo: 3, subquestionNo: 2, kind: "reason", question: "질문 1", reply: "답 1" }]);
    expect(inserted.map((r) => r.round)).toEqual([2]);
    expect(log).not.toContain("startFollowup#1");
  });

  it("같은 칸의 같은 문장을 다음 회차가 또 인용해도 그대로 넣는다 (회차마다 따로 남는다)", async () => {
    const { repo, inserted } = fakeRepo({ rounds: [row(1), row(2, { sentenceId: 301 })] });
    const d = deps(repo, generated({ quoteNo: 3 }));
    await prepareFollowupCore(session({ followupStartedAt: START }), d.deps);
    expect(d.generate.mock.calls[0][0].round).toBe(3);
    expect(inserted).toEqual([expect.objectContaining({ round: 3, answerId: 22, sentenceId: 302 })]);
  });

  it("3회를 다 냈으면 확인 질문을 끝낸다 (4회차는 없다)", async () => {
    const { repo, log } = fakeRepo({ rounds: [row(1), row(2), row(3)] });
    const d = deps(repo);
    expect(await prepareFollowupCore(session({ followupStartedAt: START }), d.deps)).toEqual({ ok: true, ready: true });
    expect(d.finish).toHaveBeenCalledOnce();
    expect(d.generate).not.toHaveBeenCalled();
    expect(log).not.toContainEqual(expect.stringContaining("insertRound"));
  });

  it("3회차 마감이 지났으면 그 회차를 내고 끝낸다", async () => {
    const { repo, log } = fakeRepo({ rounds: [row(1), row(2), row(3, { submitted: false })] });
    const d = deps(repo, generated(), AFTER_GRACE);
    await prepareFollowupCore(session({ followupStartedAt: START }), d.deps);
    expect(log).toContain("submitRound#103");
    expect(d.finish).toHaveBeenCalledOnce();
  });

  it("예전 흐름(칸마다 1개, 회차 없음)으로 시작한 응시는 끝낸다", async () => {
    const { repo } = fakeRepo();
    const d = deps(repo);
    expect(await prepareFollowupCore(session({ followupStartedAt: START }), d.deps)).toEqual({ ok: true, ready: true });
    expect(d.finish).toHaveBeenCalledOnce();
    expect(d.generate).not.toHaveBeenCalled();
  });

  it("응시 중이면 wrong_stage, 이미 끝났으면 ready", async () => {
    const { repo } = fakeRepo();
    expect(await prepareFollowupCore(session({ status: "in_progress" }), deps(repo).deps)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(await prepareFollowupCore(session({ status: "completed" }), deps(repo).deps)).toEqual({ ok: true, ready: true });
  });
});

describe("확인 질문 준비 — 공통 질문으로 대신하기", () => {
  it("만들기가 실패하면 공통 질문을 낸다: AI를 켠 소문항(1(나)) 먼저", async () => {
    const { repo, inserted } = fakeRepo();
    const d = deps(repo, { outcome: "failed", failure: "timeout" });
    expect(await prepareFollowupCore(session(), d.deps)).toEqual({ ok: true, ready: true });
    expect(inserted).toEqual([{ attemptId: 1, round: 1, answerId: 22, kind: "reason", body: "Common B", sentenceId: null, sampleId: 9 }]);
  });

  it("앞 회차에서 쓴 공통 질문은 다시 쓰지 않는다", async () => {
    const { repo, inserted } = fakeRepo({ rounds: [row(1, { sentenceId: null, sampleId: 9 })] });
    const d = deps(repo, { outcome: "failed", failure: "overloaded" });
    await prepareFollowupCore(session({ followupStartedAt: START }), d.deps);
    expect(inserted).toEqual([expect.objectContaining({ round: 2, answerId: 21, body: "Common A", sampleId: 8 })]);
  });

  it("만들기가 실패했는데 남은 공통 질문도 없으면 아무것도 넣지 않고 다시 부르게 한다 (ready: false)", async () => {
    const { repo, log } = fakeRepo({ subs: subs({ a: { commons: [] }, b: { commons: [] } }) });
    const d = deps(repo, { outcome: "failed", failure: "timeout" });
    expect(await prepareFollowupCore(session(), d.deps)).toEqual({ ok: true, ready: false });
    expect(log).not.toContainEqual(expect.stringContaining("insertRound"));
    expect(d.finish).not.toHaveBeenCalled();
  });

  it("인용할 사람의 몫 문장이 없으면(no_quote) 표시만 적고 공통 질문으로", async () => {
    const { repo, inserted, marked } = fakeRepo();
    const d = deps(repo, {
      outcome: "no_quote",
      marks: [
        { no: 1, isHumanPart: false },
        { no: 3, isHumanPart: false },
      ],
    });
    await prepareFollowupCore(session(), d.deps);
    expect(marked).toHaveLength(1);
    expect(inserted).toEqual([expect.objectContaining({ sampleId: 9, sentenceId: null })]);
  });

  it("인용할 문장도 남은 공통 질문도 없으면 더 물을 것이 없어 끝낸다", async () => {
    const { repo, log } = fakeRepo({ subs: subs({ a: { commons: [] }, b: { commons: [] } }) });
    const d = deps(repo, { outcome: "no_quote", marks: [] });
    expect(await prepareFollowupCore(session(), d.deps)).toEqual({ ok: true, ready: true });
    expect(log).toContain("startFollowup#1");
    expect(d.finish).toHaveBeenCalledOnce();
  });

  it("모든 답안이 비었으면 AI를 부르지 않고 공통 질문으로", async () => {
    const { repo, inserted } = fakeRepo({ subs: subs({ a: { sentences: [] }, b: { sentences: [] } }) });
    const d = deps(repo);
    await prepareFollowupCore(session(), d.deps);
    expect(d.generate).not.toHaveBeenCalled();
    expect(inserted).toEqual([expect.objectContaining({ sampleId: 9 })]);
  });

  it("같은 순간 다른 요청이 인용 문장을 '사람의 몫 아님'으로 먼저 적었으면 공통 질문으로", async () => {
    const { repo, inserted } = fakeRepo({ stored: new Map([[302, false]]) });
    const d = deps(repo);
    await prepareFollowupCore(session(), d.deps);
    expect(inserted).toEqual([expect.objectContaining({ sampleId: 9, sentenceId: null })]);
  });
});

type FoundRound = NonNullable<Awaited<ReturnType<FollowupWriteRepo["findRound"]>>>;

function writeRepo(r: Partial<FoundRound> | null = {}) {
  const log: string[] = [];
  const repo: FollowupWriteRepo = {
    async findRound(attemptId, round) {
      log.push(`find#${attemptId}:${round}`);
      return r === null ? null : { roundId: 100 + round, answerId: 22, createdAt: ROUND_AT, submitted: false, latest: true, latestBody: "쓰던 답", ...r };
    },
    async insertFollowupRevision(answerId, roundId, body, pasted) {
      log.push(`insert#${answerId}:${roundId}:${body}:${pasted}`);
      return "ok";
    },
    async submitRound(roundId) {
      log.push(`submitRound#${roundId}`);
      return "ok";
    },
  };
  return { repo, log };
}

describe("확인 답 자동 저장", () => {
  const s = session({ followupStartedAt: START });

  it("열린 회차의 줄로 쌓는다", async () => {
    const { repo, log } = writeRepo();
    expect(await saveFollowupAnswerCore(s, { round: 2, body: "새 답", pasted: false }, ROUND_AT, repo)).toEqual({ ok: true });
    expect(log).toEqual(["find#1:2", "insert#22:102:새 답:false"]);
  });

  it("글이 같으면 쌓지 않는다 (붙여넣기는 표시하려고 쌓는다)", async () => {
    const { repo, log } = writeRepo();
    expect(await saveFollowupAnswerCore(s, { round: 1, body: "쓰던 답", pasted: false }, ROUND_AT, repo)).toEqual({ ok: true });
    expect(log).toEqual(["find#1:1"]);
    await saveFollowupAnswerCore(s, { round: 1, body: "쓰던 답", pasted: true }, ROUND_AT, repo);
    expect(log).toContain("insert#22:101:쓰던 답:true");
  });

  it("지난 회차(가장 최근이 아님)나 없는 회차에는 쓰지 못한다", async () => {
    expect(await saveFollowupAnswerCore(s, { round: 1, body: "x", pasted: false }, ROUND_AT, writeRepo({ latest: false }).repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(await saveFollowupAnswerCore(s, { round: 1, body: "x", pasted: false }, ROUND_AT, writeRepo(null).repo)).toEqual({ ok: false, reason: "wrong_stage" });
  });

  it("낸 회차, 5분 + 15초가 지난 회차는 past_deadline (여유 15초 안은 받는다)", async () => {
    expect(await saveFollowupAnswerCore(s, { round: 1, body: "x", pasted: false }, ROUND_AT, writeRepo({ submitted: true }).repo)).toEqual({ ok: false, reason: "past_deadline" });
    expect(await saveFollowupAnswerCore(s, { round: 1, body: "x", pasted: false }, AFTER_GRACE, writeRepo().repo)).toEqual({ ok: false, reason: "past_deadline" });
    const inGrace = new Date(ROUND_END.getTime() + DEADLINE_GRACE_SECONDS * 1000);
    expect(await saveFollowupAnswerCore(s, { round: 1, body: "x", pasted: false }, inGrace, writeRepo().repo)).toEqual({ ok: true });
  });

  it.each([
    ["회차 0", { round: 0, body: "x", pasted: false }],
    ["회차 4", { round: 4, body: "x", pasted: false }],
    ["글이 아님", { round: 1, body: 3, pasted: false }],
    ["너무 긴 글", { round: 1, body: "가".repeat(MAX_FOLLOWUP_CHARS + 1), pasted: false }],
  ])("%s은 invalid_input", async (_name, input) => {
    const { repo, log } = writeRepo();
    expect(await saveFollowupAnswerCore(s, input as never, ROUND_AT, repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(log).toEqual([]);
  });

  it("확인 질문 중이 아니면 wrong_stage", async () => {
    expect(await saveFollowupAnswerCore(session({ status: "completed" }), { round: 1, body: "x", pasted: false }, ROUND_AT, writeRepo().repo)).toEqual({
      ok: false,
      reason: "wrong_stage",
    });
  });
});

describe("회차 내기 (버튼·시간 끝)", () => {
  const s = session({ followupStartedAt: START });
  const finish = () => vi.fn(async () => ({ ok: true }) as const);

  it("[이 답 내기]는 바로 낸다. 1·2회차는 확인 질문을 끝내지 않는다", async () => {
    const { repo, log } = writeRepo();
    const f = finish();
    expect(await submitFollowupRoundCore(s, { round: 1, mode: "button" }, ROUND_AT, repo, f)).toEqual({ ok: true });
    expect(log).toEqual(["find#1:1", "submitRound#101"]);
    expect(f).not.toHaveBeenCalled();
  });

  it("3회차를 내면 확인 질문을 끝낸다", async () => {
    const { repo, log } = writeRepo();
    const f = finish();
    expect(await submitFollowupRoundCore(s, { round: 3, mode: "button" }, ROUND_AT, repo, f)).toEqual({ ok: true });
    expect(log).toContain("submitRound#103");
    expect(f).toHaveBeenCalledOnce();
  });

  it("시간 끝: 서버 시각으로 5분 전이면 wrong_stage, 5분 ~ 5분 + 15초는 in_grace, 그 뒤에 낸다", async () => {
    const early = writeRepo();
    expect(await submitFollowupRoundCore(s, { round: 2, mode: "timeup" }, new Date(ROUND_END.getTime() - 1), early.repo, finish())).toEqual({
      ok: false,
      reason: "wrong_stage",
    });
    for (const after of [0, 15_000]) {
      const g = writeRepo();
      expect(await submitFollowupRoundCore(s, { round: 2, mode: "timeup" }, new Date(ROUND_END.getTime() + after), g.repo, finish())).toEqual({ ok: false, reason: "in_grace" });
      expect(g.log).not.toContainEqual(expect.stringContaining("submitRound"));
    }
    const late = writeRepo();
    expect(await submitFollowupRoundCore(s, { round: 2, mode: "timeup" }, AFTER_GRACE, late.repo, finish())).toEqual({ ok: true });
    expect(late.log).toContain("submitRound#102");
  });

  it("이미 낸 회차는 다시 내지 않는다 (두 탭·두 번 누름). 3회차면 끝내기만 마저 한다", async () => {
    const one = writeRepo({ submitted: true });
    expect(await submitFollowupRoundCore(s, { round: 1, mode: "timeup" }, ROUND_AT, one.repo, finish())).toEqual({ ok: true });
    expect(one.log).toEqual(["find#1:1"]);
    const three = writeRepo({ submitted: true });
    const f = finish();
    await submitFollowupRoundCore(s, { round: 3, mode: "button" }, ROUND_AT, three.repo, f);
    expect(f).toHaveBeenCalledOnce();
  });

  it("없는 회차는 wrong_stage, 끝난 응시는 ok, 잘못된 입력은 invalid_input", async () => {
    expect(await submitFollowupRoundCore(s, { round: 2, mode: "button" }, ROUND_AT, writeRepo(null).repo, finish())).toEqual({ ok: false, reason: "wrong_stage" });
    expect(await submitFollowupRoundCore(session({ status: "translation_check" }), { round: 3, mode: "button" }, ROUND_AT, writeRepo().repo, finish())).toEqual({ ok: true });
    expect(await submitFollowupRoundCore(s, { round: 2, mode: "later" } as never, ROUND_AT, writeRepo().repo, finish())).toEqual({ ok: false, reason: "invalid_input" });
  });
});
