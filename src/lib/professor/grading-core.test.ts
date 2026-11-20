import { describe, expect, it } from "vitest";

import {
  canGrade,
  pendingCount,
  parseScoreInput,
  readyRow,
  saveScoreCore,
  startGradingCore,
  type GradingRepo,
  type GradableAnswer,
  type ReadyRow,
} from "./grading-core";

describe("canGrade", () => {
  it("시험이 채점 중이고 응시가 완료일 때만", () => {
    expect(canGrade("grading", "completed")).toBe(true);
    expect(canGrade("open", "completed")).toBe(false);
    expect(canGrade("graded", "completed")).toBe(false);
    expect(canGrade("grading", "translation_check")).toBe(false);
    expect(canGrade("grading", "issued")).toBe(false);
  });
});

describe("parseScoreInput", () => {
  it("0부터 배점 합까지, 소수 한 자리까지", () => {
    expect(parseScoreInput({ points: 0, memo: "" }, 10)).toEqual({ points: 0, memo: null });
    expect(parseScoreInput({ points: 10, memo: "" }, 10)).toEqual({ points: 10, memo: null });
    expect(parseScoreInput({ points: 7.5, memo: "  근거 약함 " }, 10)).toEqual({ points: 7.5, memo: "근거 약함" });
    expect(parseScoreInput({ points: 0.3, memo: "" }, 10)?.points).toBe(0.3);
  });

  it("범위 밖, 소수 둘째 자리, 숫자가 아니면 null", () => {
    expect(parseScoreInput({ points: -1, memo: "" }, 10)).toBeNull();
    expect(parseScoreInput({ points: 10.5, memo: "" }, 10)).toBeNull();
    expect(parseScoreInput({ points: 7.25, memo: "" }, 10)).toBeNull();
    expect(parseScoreInput({ points: Number.NaN, memo: "" }, 10)).toBeNull();
    expect(parseScoreInput({ points: Infinity, memo: "" }, 10)).toBeNull();
    expect(parseScoreInput({ points: "5" as unknown as number, memo: "" }, 10)).toBeNull();
    expect(parseScoreInput(null as unknown as { points: number; memo: string }, 10)).toBeNull();
  });

  it("메모가 터무니없이 길거나 글이 아니면 null", () => {
    expect(parseScoreInput({ points: 1, memo: "가".repeat(2001) }, 10)).toBeNull();
    expect(parseScoreInput({ points: 1, memo: 3 as unknown as string }, 10)).toBeNull();
  });
});

const answer = (over: Partial<GradableAnswer> = {}): GradableAnswer => ({
  answerId: 11,
  attemptId: 5,
  examId: 7,
  examStatus: "grading",
  attemptStatus: "completed",
  maxPoints: 10,
  ...over,
});

function fakeRepo(
  init: { insertConflict?: boolean; answer?: GradableAnswer | null; allScored?: boolean; session?: { attemptId: number; ended: boolean } | null; ready?: ReadyRow[] } = {},
) {
  const calls: string[] = [];
  const repo: GradingRepo = {
    async findAnswer(answerId) {
      calls.push(`findAnswer ${answerId}`);
      return init.answer === undefined ? answer() : init.answer;
    },
    async insertScore(row) {
      calls.push(`insertScore ${row.answerId} ${row.points} ${row.memo}`);
      if (init.insertConflict) return "conflict";
      return "ok";
    },
    async allScored(attemptId) {
      calls.push(`allScored ${attemptId}`);
      return init.allScored ?? false;
    },
    async findSession(sessionId) {
      calls.push(`findSession ${sessionId}`);
      return init.session === undefined ? { attemptId: 5, ended: false } : init.session;
    },
    async endSession(sessionId) {
      calls.push(`endSession ${sessionId}`);
    },
    async findAttempt(attemptId) {
      calls.push(`findAttempt ${attemptId}`);
      const a = init.answer === undefined ? answer() : init.answer;
      return a ? { examId: a.examId, examStatus: a.examStatus, attemptStatus: a.attemptStatus } : null;
    },
    async listReady(examId) {
      calls.push(`listReady ${examId}`);
      return init.ready ?? [{ completed: true, excluded: false, made: true }];
    },
    async insertSession(attemptId) {
      calls.push(`insertSession ${attemptId}`);
      return 99;
    },
  };
  return { repo, calls };
}

describe("saveScoreCore", () => {
  it("확인과 넣기 사이에 [채점 완료]로 넘어가 DB가 막으면 conflict (채점 기록은 건드리지 않음)", async () => {
    const { repo, calls } = fakeRepo({ insertConflict: true, allScored: true, session: { attemptId: 5, ended: false } });
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo)).toEqual({ ok: false, reason: "conflict" });
    expect(calls).toEqual(["findAnswer 11", "listReady 7", "insertScore 11 7 null"]);
  });

  it("보이는 답안이면 점수 한 줄을 쌓는다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "" }, repo)).toEqual({ ok: true });
    expect(calls).toEqual(["findAnswer 11", "listReady 7", "insertScore 11 7 null"]);
  });

  it("안 보이는 답안(다른 교수의 시험, 없는 줄)은 not_found, 쓰지 않는다", async () => {
    const { repo, calls } = fakeRepo({ answer: null });
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "" }, repo)).toEqual({ ok: false, reason: "not_found" });
    expect(calls).toEqual(["findAnswer 11"]);
  });

  it("채점 중이 아니면 conflict", async () => {
    const { repo, calls } = fakeRepo({ answer: answer({ examStatus: "open" }) });
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "" }, repo)).toEqual({ ok: false, reason: "conflict" });
    expect(calls).toEqual(["findAnswer 11"]);
  });

  it("배점 합을 넘으면 invalid", async () => {
    const { repo, calls } = fakeRepo({ answer: answer({ maxPoints: 5 }) });
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "" }, repo)).toEqual({ ok: false, reason: "invalid" });
    expect(calls).toEqual(["findAnswer 11"]);
  });

  it("소수 배점 만점(0.8)은 받고 넘으면 막는다. 채점 기준이 없으면(배점 합 0) 0점만", async () => {
    expect(await saveScoreCore({ answerId: 11, points: 0.8, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0.8 }) }).repo)).toEqual({ ok: true });
    expect(await saveScoreCore({ answerId: 11, points: 0.9, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0.8 }) }).repo)).toEqual({ ok: false, reason: "invalid" });
    expect(await saveScoreCore({ answerId: 11, points: 0, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0 }) }).repo)).toEqual({ ok: true });
    expect(await saveScoreCore({ answerId: 11, points: 0.1, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0 }) }).repo)).toEqual({ ok: false, reason: "invalid" });
  });

  it("번호가 이상하면 DB를 보지 않고 invalid", async () => {
    const { repo, calls } = fakeRepo();
    expect(await saveScoreCore({ answerId: -1, points: 7, memo: "" }, repo)).toEqual({ ok: false, reason: "invalid" });
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "", workSessionId: 0 }, repo)).toEqual({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
  });

  it("채점 기록을 주면, 그 응시의 소문항에 점수가 다 들어간 순간 끝 시각을 적는다", async () => {
    const { repo, calls } = fakeRepo({ allScored: true });
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo)).toEqual({ ok: true });
    expect(calls).toEqual(["findAnswer 11", "listReady 7", "insertScore 11 7 null", "findSession 99", "allScored 5", "endSession 99"]);
  });

  it("아직 빈 소문항이 있으면 끝내지 않는다", async () => {
    const { repo, calls } = fakeRepo({ allScored: false });
    await saveScoreCore({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo);
    expect(calls).not.toContain("endSession 99");
  });

  it("다른 응시의 기록이거나 이미 끝난 기록이면 건드리지 않는다 (점수는 쌓인다)", async () => {
    for (const session of [{ attemptId: 6, ended: false }, { attemptId: 5, ended: true }, null]) {
      const { repo, calls } = fakeRepo({ allScored: true, session });
      expect(await saveScoreCore({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo)).toEqual({ ok: true });
      expect(calls).toContain("insertScore 11 7 null");
      expect(calls).not.toContain("endSession 99");
    }
  });
});

describe("saveScoreCore 채점 시간 끝내기 실패", () => {
  it("점수가 쌓인 뒤 채점 기록 쪽이 실패해도 저장은 성공으로 돌려준다", async () => {
    const { repo, calls } = fakeRepo({ allScored: true });
    repo.endSession = async () => {
      throw new Error("db down");
    };
    const error = console.error;
    console.error = () => {};
    try {
      expect(await saveScoreCore({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo)).toEqual({ ok: true });
    } finally {
      console.error = error;
    }
    expect(calls).toContain("insertScore 11 7 null");
  });
});

describe("startGradingCore", () => {
  it("채점할 수 있는 응시면 채점 기록을 하나 연다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await startGradingCore({ attemptId: 5 }, repo)).toEqual({ ok: true, workSessionId: 99 });
    expect(calls).toEqual(["findAttempt 5", "listReady 7", "allScored 5", "insertSession 5"]);
  });

  it("점수가 이미 다 찬 답안지는 보기만 하므로 열지 않는다", async () => {
    const { repo, calls } = fakeRepo({ allScored: true });
    expect(await startGradingCore({ attemptId: 5 }, repo)).toEqual({ ok: false, reason: "conflict" });
    expect(calls).not.toContain("insertSession 5");
  });

  it("안 보이면 not_found, 채점할 수 없으면 conflict (열지 않는다)", async () => {
    expect(await startGradingCore({ attemptId: 5 }, fakeRepo({ answer: null }).repo)).toEqual({ ok: false, reason: "not_found" });
    const { repo, calls } = fakeRepo({ answer: answer({ examStatus: "open" }) });
    expect(await startGradingCore({ attemptId: 5 }, repo)).toEqual({ ok: false, reason: "conflict" });
    expect(calls).toEqual(["findAttempt 5"]);
    expect(await startGradingCore({ attemptId: 1.5 }, repo)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("하이라이트 준비 (보안 점검 중요 7)", () => {
  const made = (over: Partial<ReadyRow> = {}): ReadyRow => ({ completed: true, excluded: false, made: true, ...over });

  it("readyRow: 답안 칸마다 highlight_runs가 있어야 만든 것", () => {
    expect(readyRow({ status: "completed", highlights_excluded_at: null, answers: [{ highlight_runs: { answer_id: 1 } }, { highlight_runs: null }] })).toEqual({
      completed: true,
      excluded: false,
      made: false,
    });
    expect(readyRow({ status: "completed", highlights_excluded_at: "2026-11-20T10:00:00Z", answers: [{ highlight_runs: null }] })).toEqual({
      completed: true,
      excluded: true,
      made: false,
    });
    expect(readyRow({ status: "issued", highlights_excluded_at: null, answers: [] })).toEqual({ completed: false, excluded: false, made: true });
  });

  it("pendingCount: 완료 응시 중 만들지도 빼지도 않은 응시만 센다", () => {
    expect(pendingCount([made(), made({ made: false }), made({ made: false, excluded: true }), made({ completed: false, made: false })])).toBe(1);
    expect(pendingCount([made(), made({ made: false, excluded: true })])).toBe(0);
  });

  it("준비 안 된 완료 응시가 있으면 채점 기록을 열지 않는다 (highlights_pending)", async () => {
    const { repo, calls } = fakeRepo({ ready: [made(), made({ made: false })] });
    expect(await startGradingCore({ attemptId: 5 }, repo)).toEqual({ ok: false, reason: "highlights_pending" });
    expect(calls).toEqual(["findAttempt 5", "listReady 7"]);
  });

  it("준비 안 된 완료 응시가 있으면 점수도 넣지 않는다 (highlights_pending)", async () => {
    const { repo, calls } = fakeRepo({ ready: [made({ made: false })] });
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "" }, repo)).toEqual({ ok: false, reason: "highlights_pending" });
    expect(calls).toEqual(["findAnswer 11", "listReady 7"]);
  });

  it("모두 만들었거나 측정에서 뺐으면 채점을 시작한다 (완료가 아닌 응시는 보지 않는다)", async () => {
    const { repo, calls } = fakeRepo({ ready: [made(), made({ made: false, excluded: true }), made({ completed: false, made: false })] });
    expect(await startGradingCore({ attemptId: 5 }, repo)).toEqual({ ok: true, workSessionId: 99 });
    expect(calls).toContain("insertSession 5");
    expect(await saveScoreCore({ answerId: 11, points: 7, memo: "" }, repo)).toEqual({ ok: true });
  });
});
