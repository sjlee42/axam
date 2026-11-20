import { describe, expect, it } from "vitest";

import { assignHighlightsCore, balancedSplit, excludeHighlightsCore, splitAvailable, splitRow, type ExcludeRepo, type HighlightsRepo } from "./highlights-core";

type Row = Awaited<ReturnType<HighlightsRepo["listAttempts"]>>[number];
const row = (attemptId: number, length: number, extra: Partial<Row> = {}): Row => ({ attemptId, completed: true, excluded: false, highlightsOn: null, length, scored: false, opened: false, ...extra });

function fakeRepo(init: { status?: "grading" | "open" | null; rows?: Row[]; raced?: boolean } = {}) {
  const calls: string[] = [];
  const repo: HighlightsRepo = {
    async findExam() {
      return init.status === null ? null : { status: init.status ?? "grading" };
    },
    async listAttempts() {
      return init.rows ?? [row(1, 100), row(2, 300), row(3, 200), row(4, 400)];
    },
    async assign(_examId, on, off) {
      calls.push(`on ${on.join(",")} off ${off.join(",")}`);
      return init.raced ? "conflict" : "ok";
    },
  };
  return { repo, calls };
}

describe("balancedSplit", () => {
  it("분량 순 이웃한 둘이 서로 다른 쪽으로 간다", () => {
    const targets = [
      { attemptId: 1, length: 100 },
      { attemptId: 2, length: 300 },
      { attemptId: 3, length: 200 },
      { attemptId: 4, length: 400 },
    ];
    // 짝: (1,3) (2,4). random 0.9 → 뒤집지 않음
    expect(balancedSplit(targets, () => 0.9)).toEqual({ on: [1, 2], off: [3, 4] });
    expect(balancedSplit(targets, () => 0.1)).toEqual({ on: [3, 4], off: [1, 2] });
  });

  it("홀수면 마지막 하나는 무작위 쪽, 모두 한 번씩만", () => {
    const targets = [1, 2, 3, 4, 5].map((id) => ({ attemptId: id, length: id * 10 }));
    const { on, off } = balancedSplit(targets, () => 0.1);
    expect([...on, ...off].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(Math.abs(on.length - off.length)).toBe(1);
  });
});

describe("assignHighlightsCore", () => {
  it("채점 중이고 점수 전이면 완료된 응시만 나눈다", async () => {
    const { repo, calls } = fakeRepo({ rows: [row(1, 100), row(2, 300), row(3, 0, { completed: false }), row(4, 200)] });
    // 분량 순 1(100) 4(200) 2(300): 짝 (1,4), 남은 2는 random 0.9 → 끔
    expect(await assignHighlightsCore({ examId: 7 }, repo, () => 0.9)).toEqual({ ok: true, on: 1, off: 2 });
    expect(calls).toEqual(["on 1 off 4,2"]);
  });

  it("채점 중이 아니거나, 점수를 넣기 시작했거나, 이미 나눴으면 막는다", async () => {
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ status: "open" }).repo, Math.random)).toEqual({ ok: false, reason: "not_grading" });
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ rows: [row(1, 1, { scored: true }), row(2, 2)] }).repo, Math.random)).toEqual({ ok: false, reason: "started" });
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ rows: [row(1, 1, { opened: true }), row(2, 2)] }).repo, Math.random)).toEqual({ ok: false, reason: "started" });
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ rows: [row(1, 1, { highlightsOn: true }), row(2, 2)] }).repo, Math.random)).toEqual({ ok: false, reason: "already" });
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ rows: [row(1, 0, { completed: false })] }).repo, Math.random)).toEqual({ ok: false, reason: "empty" });
  });

  it("측정에서 뺀 응시는 나누지 않는다 (켬·끔 없음)", async () => {
    const { repo, calls } = fakeRepo({ rows: [row(1, 100), row(2, 300, { excluded: true }), row(4, 200)] });
    expect(await assignHighlightsCore({ examId: 7 }, repo, () => 0.9)).toEqual({ ok: true, on: 1, off: 1 });
    expect(calls).toEqual(["on 1 off 4"]);
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ rows: [row(1, 1, { excluded: true })] }).repo, Math.random)).toEqual({ ok: false, reason: "empty" });
  });

  it("안 보이는 시험, 잘못된 번호, 그사이 바뀐 조건", async () => {
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ status: null }).repo, Math.random)).toEqual({ ok: false, reason: "not_found" });
    expect(await assignHighlightsCore({ examId: "7" }, fakeRepo().repo, Math.random)).toEqual({ ok: false, reason: "invalid" });
    expect(await assignHighlightsCore({ examId: 7 }, fakeRepo({ raced: true }).repo, Math.random)).toEqual({ ok: false, reason: "conflict" });
  });
});

describe("splitAvailable", () => {
  it("채점 중, 완료된 응시가 있고, 아무도 배정·점수·열람 전일 때만", () => {
    expect(splitAvailable("grading", [row(1, 1), row(2, 2, { completed: false })])).toBe(true);
    expect(splitAvailable("open", [row(1, 1)])).toBe(false);
    expect(splitAvailable("grading", [row(1, 1), row(2, 2, { opened: true })])).toBe(false);
    expect(splitAvailable("grading", [row(1, 1, { highlightsOn: false })])).toBe(false);
    expect(splitAvailable("grading", [row(1, 0, { completed: false })])).toBe(false);
    expect(splitAvailable("grading", [row(1, 1, { excluded: true })])).toBe(false);
  });
});

describe("splitRow", () => {
  it("점수는 답안 칸 어디든 하나라도, 열람은 채점 기록이 있으면", () => {
    expect(
      splitRow({ status: "completed", highlights_on: null, highlights_excluded_at: null, answers: [{ scores: [] }, { scores: [{ id: 1 }] }], work_sessions: [{ stage: "setup" }] }),
    ).toEqual({ completed: true, excluded: false, highlightsOn: null, scored: true, opened: false });
    expect(splitRow({ status: "followup", highlights_on: true, highlights_excluded_at: "2026-11-20T10:00:00Z", answers: [], work_sessions: [{ stage: "grading" }] })).toEqual({
      completed: false,
      excluded: true,
      highlightsOn: true,
      scored: false,
      opened: true,
    });
  });
});

describe("excludeHighlightsCore", () => {
  type Found = Awaited<ReturnType<ExcludeRepo["findAttempt"]>>;
  const found = (over: Partial<NonNullable<Found>> = {}): Found => ({ examStatus: "grading", attemptStatus: "completed", excluded: false, opened: false, ...over });
  function excludeRepo(attempt: Found, wrote = true) {
    const calls: string[] = [];
    const repo: ExcludeRepo = {
      async findAttempt(attemptId) {
        calls.push(`find ${attemptId}`);
        return attempt;
      },
      async exclude(attemptId) {
        calls.push(`exclude ${attemptId}`);
        return wrote;
      },
    };
    return { repo, calls };
  }

  it("채점 중, 응시 완료, 답안지를 열기 전이면 뺀 시각을 적는다", async () => {
    const { repo, calls } = excludeRepo(found());
    expect(await excludeHighlightsCore({ attemptId: 5 }, repo)).toEqual({ ok: true });
    expect(calls).toEqual(["find 5", "exclude 5"]);
  });

  it("채점 중이 아니거나, 응시가 완료가 아니거나, 이미 뺐거나, 답안지를 열었으면 conflict (적지 않는다)", async () => {
    for (const attempt of [found({ examStatus: "open" }), found({ examStatus: "graded" }), found({ attemptStatus: "followup" }), found({ excluded: true }), found({ opened: true })]) {
      const { repo, calls } = excludeRepo(attempt);
      expect(await excludeHighlightsCore({ attemptId: 5 }, repo)).toEqual({ ok: false, reason: "conflict" });
      expect(calls).toEqual(["find 5"]);
    }
  });

  it("안 보이면 not_found, 번호가 이상하면 invalid, 그사이 다른 요청이 먼저 적었으면 conflict", async () => {
    expect(await excludeHighlightsCore({ attemptId: 5 }, excludeRepo(null).repo)).toEqual({ ok: false, reason: "not_found" });
    const { repo, calls } = excludeRepo(found());
    expect(await excludeHighlightsCore({ attemptId: "5" }, repo)).toEqual({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
    expect(await excludeHighlightsCore({ attemptId: 5 }, excludeRepo(found(), false).repo)).toEqual({ ok: false, reason: "conflict" });
  });
});
