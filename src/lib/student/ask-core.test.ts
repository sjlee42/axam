// 시험 AI 질문·거절 신고
import { describe, expect, it, vi } from "vitest";

import type { JudgeInput, JudgeResult, PriorTurn } from "../exam-ai/judge";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import { askExamAiCore, MAX_QUESTION_CHARS, reportRefusalCore, type AskContext, type AskRepo, type RefusalRepo } from "./ask-core";
import { NOT_SEQUENTIAL } from "./sequential";
import type { StudentSession } from "./session-core";
import { AI_ASK_LEASE_SECONDS, AI_TURNS_PER_QUESTION } from "../rules";

const DEADLINE = new Date("2026-11-19T11:00:00Z");
const BEFORE = new Date("2026-11-19T10:30:00Z");
const PROMPT: ExamAiPrompt = { version: "t-1", text: "지시문", effort: "low", maxTokens: 100 };

function session(over: Partial<StudentSession> = {}): StudentSession {
  return {
    attemptId: 1,
    examId: 10,
    sessionNo: 1,
    pseudonym: "DEV-01",
    status: "in_progress",
    language: "en",
    startedAt: new Date("2026-11-19T10:00:00Z"),
    followupStartedAt: null,
    deadline: DEADLINE,
    ...over,
  };
}

const RULES = { allowed: ["개념 설명"], forbidden: ["사례 적용"], followup_kinds: ["reason" as const] };

function context(over: Partial<AskContext> = {}): AskContext {
  return {
    answerId: 21,
    gate: NOT_SEQUENTIAL,
    bundle: "B",
    aiQuestionLimit: 3,
    rules: RULES,
    passage: "제시문",
    subquestionPrompt: "발문",
    examForbidden: [{ questionPosition: 1, position: 1, prompt: "발문", bundle: "B", forbidden: ["사례 적용"] }],
    materials: [{ materialId: 7, title: "03-동기부여", unit: "page", pageCount: 62 }],
    ...over,
  };
}

const HISTORY: PriorTurn[] = [
  { question: "앞 질문", outcome: "answered", reply: "앞 답" },
  { question: "거절된 질문", outcome: "refused", reply: "안 돼요" },
];

const ANSWERED: JudgeResult = { outcome: "answered", reason: "개념", reply: "답변", citedPages: [{ material_id: 7, page: 29 }], droppedPages: [] };

type InsertRefused = "limit" | "past_deadline" | "wrong_stage" | "subquestion_closed";

function setup(
  opts: {
    ctx?: AskContext | null;
    history?: PriorTurn[];
    lease?: "busy" | "turn_limit";
    releaseFails?: boolean;
    judge?: JudgeResult | Error;
    insert?: InsertRefused;
    savedTurnNo?: number;
    deadlineAfter?: Date | null;
    now?: Date[];
  } = {},
) {
  const log: string[] = [];
  const inserted: Parameters<AskRepo["insertTurn"]>[] = [];
  const judged: JudgeInput[] = [];
  const repo: AskRepo = {
    async loadAskContext(attemptId, examId, subquestionId) {
      log.push(`load:${attemptId}:${examId}:${subquestionId}`);
      return opts.ctx === undefined ? context() : opts.ctx;
    },
    async loadHistory(answerId) {
      log.push(`history:${answerId}`);
      return opts.history ?? HISTORY;
    },
    async beginAsk(answerId, maxTurns, leaseSeconds) {
      log.push(`begin:${answerId}:${maxTurns}:${leaseSeconds}`);
      return opts.lease ? { ok: false, reason: opts.lease } : { ok: true, token: "tok" };
    },
    async endAsk(answerId, token) {
      log.push(`end:${answerId}:${token}`);
      if (opts.releaseFails) throw new Error("db down");
    },
    async loadMaterialPages(materialId, pageCount) {
      log.push(`pages:${materialId}:${pageCount}`);
      return [{ page: 1, body: "1쪽 글" }];
    },
    async currentDeadline(attemptId) {
      log.push(`deadline:${attemptId}`);
      return opts.deadlineAfter === undefined ? DEADLINE : opts.deadlineAfter;
    },
    async insertTurn(...args) {
      log.push("insert");
      inserted.push(args);
      return opts.insert ? { ok: false, reason: opts.insert } : { ok: true, turnNo: opts.savedTurnNo ?? 3 };
    },
  };
  const times = opts.now ?? [BEFORE, BEFORE];
  let i = 0;
  const judge = vi.fn(async (input: JudgeInput, scope: unknown) => {
    void scope;
    log.push("judge");
    judged.push(input);
    if (opts.judge instanceof Error) throw opts.judge;
    return opts.judge ?? ANSWERED;
  });
  const deps = { repo, judge, prompt: PROMPT, now: () => times[Math.min(i++, times.length - 1)] };
  return { deps, log, inserted, judged, judge };
}

const ask = { subquestionId: 5, question: "  What is equity theory?  " };

describe("시험 AI 질문", () => {
  it("답함: 판정 함수에 소문항 내용·규칙·앞선 대화·자료를 넘기고, 대화 줄을 남기고, 남은 횟수를 돌려준다", async () => {
    const { deps, log, inserted, judged, judge } = setup();
    const r = await askExamAiCore(session(), ask, deps);
    expect(r).toEqual({
      ok: true,
      turn: { turnNo: 3, question: "What is equity theory?", outcome: "answered", reply: "답변", citedPages: [{ material_id: 7, page: 29 }], reported: false },
      aiQuestionsLeft: 1,
    });
    expect(log).toEqual(["load:1:10:5", "begin:21:9:60", "history:21", "pages:7:62", "judge", "deadline:1", "insert", "end:21:tok"]);
    expect(judged[0]).toMatchObject({
      prompt: PROMPT,
      bundle: "B",
      rules: RULES,
      passage: "제시문",
      subquestionPrompt: "발문",
      language: "en",
      examForbidden: context().examForbidden,
      materials: [{ materialId: 7, title: "03-동기부여", unit: "page", pages: [{ page: 1, body: "1쪽 글" }] }],
      history: HISTORY,
      question: "What is equity theory?",
    });
    expect(judge.mock.calls[0][1]).toEqual({ purpose: "exam_ai", examId: 10, attemptId: 1 });
    expect(inserted[0]).toEqual([21, { question: "What is equity theory?", outcome: "answered", reason: "개념", reply: "답변", citedPages: [{ material_id: 7, page: 29 }] }]);
  });

  it("거절: 대화 줄을 남기고 남은 횟수는 그대로다", async () => {
    const { deps } = setup({ judge: { outcome: "refused", reason: "적용 요청", reply: "개념만 물어보세요", citedPages: [] } });
    const r = await askExamAiCore(session(), ask, deps);
    expect(r).toMatchObject({ ok: true, turn: { outcome: "refused", reply: "개념만 물어보세요", citedPages: [] }, aiQuestionsLeft: 2 });
  });

  it("AI 장애: 'failed' 줄(이유에 분류)을 남기고 횟수에서 뺀다", async () => {
    const { deps, inserted } = setup({ judge: { outcome: "failed", failure: "timeout" } });
    const r = await askExamAiCore(session(), ask, deps);
    expect(r).toMatchObject({ ok: true, turn: { outcome: "failed", reply: null }, aiQuestionsLeft: 2 });
    expect(inserted[0][1]).toEqual({ question: "What is equity theory?", outcome: "failed", reason: "timeout", reply: null, citedPages: [] });
  });

  it.each([
    ["빈 질문", { subquestionId: 5, question: "   " }],
    ["너무 긴 질문", { subquestionId: 5, question: "가".repeat(MAX_QUESTION_CHARS + 1) }],
    ["소문항 번호가 이상함", { subquestionId: 0, question: "q" }],
    ["모양이 틀림", null],
  ])("%s은 부르지 않고 invalid_input", async (_name, input) => {
    const { deps, log } = setup();
    expect(await askExamAiCore(session(), input as typeof ask, deps)).toEqual({ ok: false, reason: "invalid_input" });
    expect(log).toEqual([]);
  });

  it("응시 중이 아니면 wrong_stage (확인 질문 중 시험 AI 요청은 서버가 거부)", async () => {
    const { deps, log } = setup();
    expect(await askExamAiCore(session({ status: "followup", deadline: null }), ask, deps)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });

  it("마감이 지났으면(여유 없이) 부르지 않는다", async () => {
    const { deps, log } = setup({ now: [new Date(DEADLINE.getTime() + 1000)] });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "past_deadline" });
    expect(log).toEqual([]);
  });

  it("이 응시의 소문항이 아니면 unknown_subquestion", async () => {
    const { deps, log } = setup({ ctx: null });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "unknown_subquestion" });
    expect(log).toEqual(["load:1:10:5"]);
  });

  describe("소문항 순서대로 풀기", () => {
    it.each([
      ["아직 열리지 않은 뒤 소문항", 6],
      ["이미 낸 앞 소문항 (지금 열린 것은 다음 소문항)", 6],
      ["다 낸 뒤", null],
    ])("%s이면 Claude를 부르지 않고 칸도 잡지 않는다 (subquestion_closed)", async (_name, current) => {
      const { deps, log, judge } = setup({ ctx: context({ gate: { sequential: true, currentSubquestionId: current } }) });
      expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "subquestion_closed" });
      expect(log).toEqual(["load:1:10:5"]);
      expect(judge).not.toHaveBeenCalled();
    });

    it("지금 열린 소문항이면 평소처럼 묻는다", async () => {
      const { deps, log } = setup({ ctx: context({ gate: { sequential: true, currentSubquestionId: 5 } }) });
      expect(await askExamAiCore(session(), ask, deps)).toMatchObject({ ok: true });
      expect(log).toContain("judge");
    });

    it("지금 열린 소문항이어도 A 묶음이면 AI 꺼짐", async () => {
      const { deps } = setup({ ctx: context({ bundle: "A", gate: { sequential: true, currentSubquestionId: 5 } }) });
      expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "ai_off" });
    });

    it("기다리는 사이 학생이 그 소문항을 냈으면 DB가 대화 줄을 막고 subquestion_closed", async () => {
      const { deps } = setup({ ctx: context({ gate: { sequential: true, currentSubquestionId: 5 } }), insert: "subquestion_closed" });
      expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "subquestion_closed" });
    });
  });

  it.each([["A", "A" as const], ["묶음 없음", null]])("%s 소문항은 Claude를 부르지 않는다 (AI 꺼짐)", async (_name, bundle) => {
    const { deps, log } = setup({ ctx: context({ bundle }) });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "ai_off" });
    expect(log).not.toContain("judge");
  });

  it("남은 횟수가 없으면 부르기 전에 막는다 (헛호출을 줄이려고)", async () => {
    const history = [1, 2, 3].map((n) => ({ question: `질문 ${n}`, outcome: "answered" as const, reply: "답" }));
    const { deps, log } = setup({ history });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "no_questions_left" });
    expect(log).not.toContain("judge");
    expect(log).toContain("end:21:tok"); // 잡은 칸은 놓는다
  });

  it("거절·장애는 한도 이상 쌓여도 횟수에 들지 않아 질문이 통과한다 (답을 받은 질문만 센다)", async () => {
    const history = [
      { question: "q1", outcome: "refused" as const, reply: "안 돼요" },
      { question: "q2", outcome: "failed" as const, reply: null },
      { question: "q3", outcome: "refused" as const, reply: "안 돼요" },
      { question: "q4", outcome: "answered" as const, reply: "답" },
      { question: "q5", outcome: "failed" as const, reply: null },
    ];
    const { deps, log } = setup({ history, savedTurnNo: 6 });
    expect(await askExamAiCore(session(), ask, deps)).toMatchObject({ ok: true, turn: { turnNo: 6 }, aiQuestionsLeft: 1 });
    expect(log).toContain("judge");
  });

  it("대화 번호는 질문 전에 읽은 기록이 아니라 저장한 줄의 실제 순번이다 (두 탭에서 동시에 물어도 겹치지 않는다)", async () => {
    // 질문 전에 읽은 대화는 2개지만, 그사이 다른 탭의 질문이 먼저 저장되어 이 줄은 4번째다
    const { deps } = setup({ savedTurnNo: 4 });
    expect(await askExamAiCore(session(), ask, deps)).toMatchObject({ ok: true, turn: { turnNo: 4 } });
  });

  it("동시에 온 질문을 DB가 막았으면(횟수 넘김) 그 답은 학생에게 보내지 않는다", async () => {
    const { deps } = setup({ insert: "limit" });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "no_questions_left" });
  });

  it("응답을 기다리는 사이 마감이 지났으면 대화 줄을 남기지 않고 보여 주지도 않는다", async () => {
    const { deps, log } = setup({ now: [BEFORE, new Date(DEADLINE.getTime() + 1)] });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "past_deadline" });
    expect(log).not.toContain("insert");
  });

  it("기다리는 사이 시간이 연장됐으면 새 마감으로 본다", async () => {
    const later = new Date(DEADLINE.getTime() + 60_000);
    const { deps } = setup({ now: [BEFORE, new Date(DEADLINE.getTime() + 1)], deadlineAfter: later });
    expect(await askExamAiCore(session(), ask, deps)).toMatchObject({ ok: true });
  });

  it("기다리는 사이 제출됐으면(마감 없음) wrong_stage, 줄을 남기지 않는다", async () => {
    const { deps, log } = setup({ deadlineAfter: null });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).not.toContain("insert");
  });

  it.each([["past_deadline"], ["wrong_stage"]] as const)("DB가 %s로 막으면 그대로 돌려준다", async (reason) => {
    const { deps } = setup({ insert: reason });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason });
  });

  it("AI 장애 줄을 DB가 막아도 학생에게는 장애로만 알린다", async () => {
    const { deps } = setup({ judge: { outcome: "failed", failure: "overloaded" }, insert: "limit" });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "ai_unavailable" });
  });
});

// 보안 점검: 한 학생이 시험 AI를 무제한·동시에 부르는 것 막기
describe("시험 AI 질문: 답안 칸 잡기·대화 수 상한", () => {
  it("같은 칸의 다른 질문이 진행 중이면(busy) 기록도 읽지 않고 Claude를 부르지 않는다. 잡지 못한 칸은 놓지 않는다", async () => {
    const { deps, log, judge } = setup({ lease: "busy" });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "busy" });
    expect(log).toEqual(["load:1:10:5", "begin:21:9:60"]);
    expect(judge).not.toHaveBeenCalled();
  });

  it("대화 수 상한: 칸을 잡을 때 질문 횟수 한도 × 상수를 넘기고, DB가 상한으로 거절하면 turn_limit (Claude 0번)", async () => {
    const { deps, log, judge } = setup({ ctx: context({ aiQuestionLimit: 10 }), lease: "turn_limit" });
    expect(await askExamAiCore(session(), ask, deps)).toEqual({ ok: false, reason: "turn_limit" });
    expect(log).toEqual(["load:1:10:5", `begin:21:${10 * AI_TURNS_PER_QUESTION}:${AI_ASK_LEASE_SECONDS}`]);
    expect(judge).not.toHaveBeenCalled();
  });

  it("판정 중 예외가 나도 잡은 칸은 놓는다", async () => {
    const { deps, log } = setup({ judge: new Error("boom") });
    await expect(askExamAiCore(session(), ask, deps)).rejects.toThrow("boom");
    expect(log.at(-1)).toBe("end:21:tok");
  });

  it("칸 놓기가 실패해도 학생 응답은 그대로다 (임대 시간이 지나면 풀린다)", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = setup({ releaseFails: true });
    expect(await askExamAiCore(session(), ask, deps)).toMatchObject({ ok: true, aiQuestionsLeft: 1 });
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

function refusalRepo(turn: { id: number; outcome: string } | null, insert: "ok" | "duplicate" = "ok") {
  const log: string[] = [];
  const repo: RefusalRepo = {
    async findTurn(attemptId, subquestionId, turnNo) {
      log.push(`find:${attemptId}:${subquestionId}:${turnNo}`);
      return turn;
    },
    async insertRefusalReport(turnId) {
      log.push(`report:${turnId}`);
      return insert;
    },
  };
  return { repo, log };
}

describe("AI 거절 신고", () => {
  it("이 응시의 그 소문항 n번째 대화가 거절이면 신고를 남긴다", async () => {
    const { repo, log } = refusalRepo({ id: 99, outcome: "refused" });
    expect(await reportRefusalCore(session(), { subquestionId: 5, turnNo: 2 }, repo)).toEqual({ ok: true });
    expect(log).toEqual(["find:1:5:2", "report:99"]);
  });

  it("같은 대화를 두 번 신고해도 ok (하나만 남는다)", async () => {
    const { repo } = refusalRepo({ id: 99, outcome: "refused" }, "duplicate");
    expect(await reportRefusalCore(session(), { subquestionId: 5, turnNo: 2 }, repo)).toEqual({ ok: true });
  });

  it.each([["answered"], ["failed"]])("거절이 아닌 대화(%s)는 받지 않는다", async (outcome) => {
    const { repo, log } = refusalRepo({ id: 99, outcome });
    expect(await reportRefusalCore(session(), { subquestionId: 5, turnNo: 1 }, repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(log).not.toContainEqual(expect.stringContaining("report"));
  });

  it("없는 대화는 받지 않는다", async () => {
    const { repo } = refusalRepo(null);
    expect(await reportRefusalCore(session(), { subquestionId: 5, turnNo: 9 }, repo)).toEqual({ ok: false, reason: "invalid_input" });
  });

  it.each([
    [{ subquestionId: 5, turnNo: 0 }],
    [{ subquestionId: -1, turnNo: 1 }],
    [{ subquestionId: 5, turnNo: 1.5 }],
  ])("번호가 이상하면 찾지도 않는다 %o", async (input) => {
    const { repo, log } = refusalRepo({ id: 99, outcome: "refused" });
    expect(await reportRefusalCore(session(), input, repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(log).toEqual([]);
  });

  it("응시 중이 아니면 받지 않는다", async () => {
    const { repo } = refusalRepo({ id: 99, outcome: "refused" });
    expect(await reportRefusalCore(session({ status: "followup" }), { subquestionId: 5, turnNo: 2 }, repo)).toEqual({ ok: false, reason: "wrong_stage" });
  });
});
