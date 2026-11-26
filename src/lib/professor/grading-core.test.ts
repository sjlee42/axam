import { describe, expect, it } from "vitest";

import {
  canGrade,
  MAX_SCORE_BATCH,
  pendingCount,
  parseScoreBatch,
  parseScoreInput,
  parsePointsText,
  parseScoreNext,
  readyRow,
  scoreChanged,
  saveScoresCore,
  scoreNextPath,
  startGradingCore,
  type GradingRepo,
  type GradableAnswer,
  type ReadyRow,
} from "./grading-core";
import { SETUP_LIMITS } from "./setup-core";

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
  init: {
    insertConflict?: boolean;
    answer?: GradableAnswer | null;
    answers?: GradableAnswer[];
    allScored?: boolean;
    session?: { attemptId: number; ended: boolean } | null;
    ready?: ReadyRow[];
    /** 이 답안 칸 넣기에서 예외. */
    throwOn?: number;
    conflictOn?: number;
  } = {},
) {
  const calls: string[] = [];
  const one = () => (init.answer === undefined ? answer() : init.answer);
  const repo: GradingRepo = {
    async findAnswers(answerIds) {
      calls.push(`findAnswers ${answerIds.join(",")}`);
      const pool = init.answers ?? (one() ? [one()!] : []);
      return pool.filter((a) => answerIds.includes(a.answerId));
    },
    async insertScore(row) {
      calls.push(`insertScore ${row.answerId} ${row.points} ${row.memo}`);
      if (init.throwOn === row.answerId) throw new Error("db down");
      if (init.insertConflict || init.conflictOn === row.answerId) return "conflict";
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
      const a = one();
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

/** 칸 하나 저장 (예전 한 칸 저장과 같은 검사). */
const saveOne = (input: { answerId: number; points: number; memo: string; workSessionId?: number }, repo: GradingRepo) => {
  const { workSessionId, ...item } = input;
  return saveScoresCore({ items: [item], ...(workSessionId === undefined ? {} : { workSessionId }) }, repo);
};
const ok = (answerId = 11) => ({ ok: true, examId: 7, results: [{ answerId, ok: true }] });
const failed = (reason: string, answerId = 11) => ({ ok: false, reason: "some_failed", results: [{ answerId, ok: false, reason }] });

const silence = async <T>(run: () => Promise<T>): Promise<T> => {
  const error = console.error;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = error;
  }
};

describe("parsePointsText", () => {
  it("앞뒤 공백을 지우고 숫자 모양만 받는다. 비면 null", () => {
    expect(parsePointsText("")).toBeNull();
    expect(parsePointsText("   ")).toBeNull();
    expect(parsePointsText(" 5 ")).toBe(5);
    expect(parsePointsText("5.0")).toBe(5);
    expect(parsePointsText("7.5")).toBe(7.5);
    expect(parsePointsText(".5")).toBe(0.5);
    expect(parsePointsText("5.")).toBe(5);
    for (const t of ["1e1", "0x5", "-1", "5점", "five", "1,5", "+3"]) expect(parsePointsText(t)).toBeNaN();
  });
});

describe("scoreChanged", () => {
  const current = { points: 5, memo: "근거 약함" };
  it("점수는 숫자 값으로, 메모는 앞뒤 공백을 지우고 비교한다 (같은 값을 한 줄 더 쌓지 않게)", () => {
    expect(scoreChanged({ points: "5", memo: "근거 약함" }, current)).toBe(false);
    expect(scoreChanged({ points: "5.0", memo: " 근거 약함 " }, current)).toBe(false);
    expect(scoreChanged({ points: " 5", memo: "근거 약함" }, current)).toBe(false);
    expect(scoreChanged({ points: "6", memo: "근거 약함" }, current)).toBe(true);
    expect(scoreChanged({ points: "5", memo: "근거 충분" }, current)).toBe(true);
  });

  it("지금 점수를 비우거나 숫자가 아니면 달라진 것 (저장은 막힌다)", () => {
    expect(scoreChanged({ points: "", memo: "근거 약함" }, current)).toBe(true);
    expect(scoreChanged({ points: "abc", memo: "근거 약함" }, current)).toBe(true);
  });

  it("지금 점수가 없으면 무엇이든 넣었을 때만 달라진 것. 메모 없음(null)은 빈 메모와 같다", () => {
    expect(scoreChanged({ points: "", memo: "  " }, null)).toBe(false);
    expect(scoreChanged({ points: "0", memo: "" }, null)).toBe(true);
    expect(scoreChanged({ points: "", memo: "메모만" }, null)).toBe(true);
    expect(scoreChanged({ points: "3", memo: " " }, { points: 3, memo: null })).toBe(false);
  });
});

describe("parseScoreBatch", () => {
  it("칸 1개 이상, 상한은 시험 한 장의 소문항 수 상한 (setup-core에서 계산)", () => {
    expect(MAX_SCORE_BATCH).toBe(SETUP_LIMITS.questions * SETUP_LIMITS.subquestionsPerQuestion);
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ answerId: i + 1, points: 1, memo: "" }));
    expect(parseScoreBatch({ items: items(1) })?.items).toHaveLength(1);
    expect(parseScoreBatch({ items: items(MAX_SCORE_BATCH) })?.items).toHaveLength(MAX_SCORE_BATCH);
    expect(parseScoreBatch({ items: items(MAX_SCORE_BATCH + 1) })).toBeNull();
    expect(parseScoreBatch({ items: [] })).toBeNull();
  });

  it("답안 칸 번호가 양의 정수가 아니거나 겹치면, 채점 기록 번호가 이상하면 null", () => {
    expect(parseScoreBatch({ items: [{ answerId: 0, points: 1, memo: "" }] })).toBeNull();
    expect(parseScoreBatch({ items: [{ answerId: 1.5, points: 1, memo: "" }] })).toBeNull();
    expect(parseScoreBatch({ items: [{ answerId: "1", points: 1, memo: "" }] })).toBeNull();
    expect(parseScoreBatch({ items: [{ answerId: 1, points: 1, memo: "" }, { answerId: 1, points: 2, memo: "" }] })).toBeNull();
    expect(parseScoreBatch({ items: [{ answerId: 1, points: 1, memo: "" }], workSessionId: -3 })).toBeNull();
    expect(parseScoreBatch({ items: [null] })).toBeNull();
    expect(parseScoreBatch(null)).toBeNull();
    expect(parseScoreBatch({ items: "x" })).toBeNull();
    expect(parseScoreBatch({ items: [{ answerId: 1, points: 1, memo: "" }], workSessionId: 9 })).toEqual({ items: [{ answerId: 1, points: 1, memo: "" }], workSessionId: 9 });
  });
});

describe("parseScoreNext · scoreNextPath", () => {
  it("다음 응시(양의 정수) 또는 학생 목록. 없으면 null, 모양이 틀리면 invalid", () => {
    expect(parseScoreNext(undefined)).toBeNull();
    expect(parseScoreNext({ kind: "roster" })).toEqual({ kind: "roster" });
    expect(parseScoreNext({ kind: "attempt", attemptId: 8 })).toEqual({ kind: "attempt", attemptId: 8 });
    expect(parseScoreNext({ kind: "attempt", attemptId: 0 })).toBe("invalid");
    expect(parseScoreNext({ kind: "attempt", attemptId: "8" })).toBe("invalid");
    expect(parseScoreNext({ kind: "attempt" })).toBe("invalid");
    expect(parseScoreNext({ kind: "/evil" })).toBe("invalid");
    expect(parseScoreNext("/prof")).toBe("invalid");
  });

  it("경로는 서버가 시험 번호로 만든다", () => {
    expect(scoreNextPath(7, { kind: "roster" })).toBe("/prof/exams/7");
    expect(scoreNextPath(7, { kind: "attempt", attemptId: 8 })).toBe("/prof/exams/7/attempts/8");
  });
});

describe("saveScoresCore (칸 하나)", () => {
  it("확인과 넣기 사이에 [채점 완료]로 넘어가 DB가 막으면 conflict (채점 기록은 건드리지 않음)", async () => {
    const { repo, calls } = fakeRepo({ insertConflict: true, allScored: true, session: { attemptId: 5, ended: false } });
    expect(await saveOne({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo)).toEqual(failed("conflict"));
    expect(calls).toEqual(["findAnswers 11", "listReady 7", "insertScore 11 7 null"]);
  });

  it("보이는 답안이면 점수 한 줄을 쌓는다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await saveOne({ answerId: 11, points: 7, memo: "" }, repo)).toEqual(ok());
    expect(calls).toEqual(["findAnswers 11", "listReady 7", "insertScore 11 7 null"]);
  });

  it("안 보이는 답안(다른 교수의 시험, 없는 줄)은 not_found, 쓰지 않는다", async () => {
    const { repo, calls } = fakeRepo({ answer: null });
    expect(await saveOne({ answerId: 11, points: 7, memo: "" }, repo)).toEqual(failed("not_found"));
    expect(calls).toEqual(["findAnswers 11"]);
  });

  it("채점 중이 아니거나 응시가 완료가 아니면 conflict", async () => {
    for (const a of [answer({ examStatus: "open" }), answer({ examStatus: "graded" }), answer({ attemptStatus: "followup" })]) {
      const { repo, calls } = fakeRepo({ answer: a });
      expect(await saveOne({ answerId: 11, points: 7, memo: "" }, repo)).toEqual(failed("conflict"));
      expect(calls).toEqual(["findAnswers 11"]);
    }
  });

  it("배점 합을 넘거나 소수 둘째 자리, 메모가 2000자를 넘으면 invalid", async () => {
    for (const input of [
      { answerId: 11, points: 7, memo: "" },
      { answerId: 11, points: 2.25, memo: "" },
      { answerId: 11, points: 1, memo: "가".repeat(2001) },
      { answerId: 11, points: Number.NaN, memo: "" },
    ]) {
      const { repo, calls } = fakeRepo({ answer: answer({ maxPoints: 5 }) });
      expect(await saveOne(input, repo)).toEqual(failed("invalid"));
      expect(calls).toEqual(["findAnswers 11"]);
    }
  });

  it("소수 배점 만점(0.8)은 받고 넘으면 막는다. 채점 기준이 없으면(배점 합 0) 0점만", async () => {
    expect(await saveOne({ answerId: 11, points: 0.8, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0.8 }) }).repo)).toEqual(ok());
    expect(await saveOne({ answerId: 11, points: 0.9, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0.8 }) }).repo)).toEqual(failed("invalid"));
    expect(await saveOne({ answerId: 11, points: 0, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0 }) }).repo)).toEqual(ok());
    expect(await saveOne({ answerId: 11, points: 0.1, memo: "" }, fakeRepo({ answer: answer({ maxPoints: 0 }) }).repo)).toEqual(failed("invalid"));
  });

  it("번호가 이상하면 DB를 보지 않고 bad_request (칸의 점수 범위 오류 invalid와 다르다)", async () => {
    const { repo, calls } = fakeRepo();
    expect(await saveOne({ answerId: -1, points: 7, memo: "" }, repo)).toEqual({ ok: false, reason: "bad_request" });
    expect(await saveOne({ answerId: 11, points: 7, memo: "", workSessionId: 0 }, repo)).toEqual({ ok: false, reason: "bad_request" });
    expect(calls).toEqual([]);
  });

  it("채점 기록을 주면, 그 응시의 소문항에 점수가 다 들어간 순간 끝 시각을 적는다", async () => {
    const { repo, calls } = fakeRepo({ allScored: true });
    expect(await saveOne({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo)).toEqual(ok());
    expect(calls).toEqual(["findAnswers 11", "listReady 7", "insertScore 11 7 null", "findSession 99", "allScored 5", "endSession 99"]);
  });

  it("아직 빈 소문항이 있으면 끝내지 않는다", async () => {
    const { repo, calls } = fakeRepo({ allScored: false });
    await saveOne({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo);
    expect(calls).not.toContain("endSession 99");
  });

  it("다른 응시의 기록이거나 이미 끝난 기록이면 건드리지 않는다 (점수는 쌓인다)", async () => {
    for (const session of [{ attemptId: 6, ended: false }, { attemptId: 5, ended: true }, null]) {
      const { repo, calls } = fakeRepo({ allScored: true, session });
      expect(await saveOne({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo)).toEqual(ok());
      expect(calls).toContain("insertScore 11 7 null");
      expect(calls).not.toContain("endSession 99");
    }
  });

  it("점수가 쌓인 뒤 채점 기록 쪽이 실패해도 저장은 성공으로 돌려준다", async () => {
    const { repo, calls } = fakeRepo({ allScored: true });
    repo.endSession = async () => {
      throw new Error("db down");
    };
    expect(await silence(() => saveOne({ answerId: 11, points: 7, memo: "", workSessionId: 99 }, repo))).toEqual(ok());
    expect(calls).toContain("insertScore 11 7 null");
  });
});

describe("saveScoresCore (여러 칸 한 번에)", () => {
  const three = [answer({ answerId: 11 }), answer({ answerId: 12 }), answer({ answerId: 13 })];
  const items = [
    { answerId: 11, points: 1, memo: "" },
    { answerId: 12, points: 2, memo: " 근거 " },
    { answerId: 13, points: 3, memo: "" },
  ];

  it("확인은 한 번씩 (답안 칸 읽기·하이라이트 준비), 넣기는 칸마다 차례로, 채점 기록은 마지막에 한 번", async () => {
    const { repo, calls } = fakeRepo({ answers: three, allScored: true });
    expect(await saveScoresCore({ items, workSessionId: 99 }, repo)).toEqual({
      ok: true,
      examId: 7,
      results: [
        { answerId: 11, ok: true },
        { answerId: 12, ok: true },
        { answerId: 13, ok: true },
      ],
    });
    expect(calls).toEqual([
      "findAnswers 11,12,13",
      "listReady 7",
      "insertScore 11 1 null",
      "insertScore 12 2 근거",
      "insertScore 13 3 null",
      "findSession 99",
      "allScored 5",
      "endSession 99",
    ]);
  });

  it("한 칸에서 예외가 나도 앞뒤 칸은 넣고 성공으로 남긴다. 채점 기록 끝내기는 예전 점수까지 합쳐 본다", async () => {
    const { repo, calls } = fakeRepo({ answers: three, throwOn: 12, allScored: false });
    expect(await silence(() => saveScoresCore({ items, workSessionId: 99 }, repo))).toEqual({
      ok: false,
      reason: "some_failed",
      results: [
        { answerId: 11, ok: true },
        { answerId: 12, ok: false, reason: "error" },
        { answerId: 13, ok: true },
      ],
    });
    expect(calls).toContain("insertScore 13 3 null");
    expect(calls).toContain("allScored 5");
    expect(calls).not.toContain("endSession 99");
  });

  it("한 칸만 DB가 막으면 그 칸만 conflict", async () => {
    const { repo } = fakeRepo({ answers: three, conflictOn: 13 });
    const r = await saveScoresCore({ items }, repo);
    expect(r.ok).toBe(false);
    expect("results" in r && r.results.map((x) => x.ok)).toEqual([true, true, false]);
  });

  it("틀린 칸·안 보이는 칸은 넣지 않고 나머지는 넣는다", async () => {
    const { repo, calls } = fakeRepo({ answers: [answer({ answerId: 11, maxPoints: 0.5 }), answer({ answerId: 12 })] });
    expect(await saveScoresCore({ items }, repo)).toEqual({
      ok: false,
      reason: "some_failed",
      results: [
        { answerId: 11, ok: false, reason: "invalid" },
        { answerId: 12, ok: true },
        { answerId: 13, ok: false, reason: "not_found" },
      ],
    });
    expect(calls.filter((c) => c.startsWith("insertScore"))).toEqual(["insertScore 12 2 근거"]);
  });

  it("하이라이트가 덜 준비됐으면 아무 칸도 넣지 않는다", async () => {
    const { repo, calls } = fakeRepo({ answers: three, ready: [{ completed: true, excluded: false, made: false }] });
    const r = await saveScoresCore({ items, workSessionId: 99 }, repo);
    expect("results" in r && r.results.every((x) => !x.ok && x.reason === "highlights_pending")).toBe(true);
    expect(calls).toEqual(["findAnswers 11,12,13", "listReady 7"]);
  });

  it("여러 응시의 칸이 섞이면 아무것도 넣지 않는다 (bad_request)", async () => {
    const { repo, calls } = fakeRepo({ answers: [answer({ answerId: 11 }), answer({ answerId: 12, attemptId: 6 })] });
    expect(await saveScoresCore({ items: items.slice(0, 2) }, repo)).toEqual({ ok: false, reason: "bad_request" });
    expect(calls).toEqual(["findAnswers 11,12"]);
  });

  it("하나도 넣지 못했으면 채점 기록은 보지 않는다", async () => {
    const { repo, calls } = fakeRepo({ answers: three, insertConflict: true, allScored: true });
    await saveScoresCore({ items, workSessionId: 99 }, repo);
    expect(calls).not.toContain("findSession 99");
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
    expect(await saveOne({ answerId: 11, points: 7, memo: "" }, repo)).toEqual(failed("highlights_pending"));
    expect(calls).toEqual(["findAnswers 11", "listReady 7"]);
  });

  it("모두 만들었거나 측정에서 뺐으면 채점을 시작한다 (완료가 아닌 응시는 보지 않는다)", async () => {
    const { repo, calls } = fakeRepo({ ready: [made(), made({ made: false, excluded: true }), made({ completed: false, made: false })] });
    expect(await startGradingCore({ attemptId: 5 }, repo)).toEqual({ ok: true, workSessionId: 99 });
    expect(calls).toContain("insertSession 5");
    expect(await saveOne({ answerId: 11, points: 7, memo: "" }, repo)).toEqual(ok());
  });
});
