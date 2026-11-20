import { describe, expect, it } from "vitest";

import { cluesOpen, confidenceFromSessions, confidenceRow, nextPhase, recordConfidenceCore, type ConfidenceRepo } from "./confidence-core";

function fakeRepo(init: {
  exam?: "grading" | "graded" | "open";
  attempt?: "completed" | "followup";
  visible?: boolean;
  row?: { sessionId: number; before: number; after: number | null } | null;
  latest?: number | null;
  raced?: boolean;
} = {}) {
  const calls: string[] = [];
  const repo: ConfidenceRepo = {
    async findAttempt() {
      return init.visible === false ? null : { examStatus: init.exam ?? "grading", attemptStatus: init.attempt ?? "completed" };
    },
    async findConfidenceRow() {
      return init.row ?? null;
    },
    async latestSession() {
      return init.latest === undefined ? 9 : init.latest;
    },
    async setBefore(id, v) {
      calls.push(`before ${id} ${v}`);
      return !init.raced;
    },
    async setAfter(id, v) {
      calls.push(`after ${id} ${v}`);
      return !init.raced;
    },
  };
  return { repo, calls };
}

describe("cluesOpen / nextPhase", () => {
  it("채점할 수 있는 답안지는 전을 적어야 단서가 열린다", () => {
    expect(cluesOpen("grading", "completed", { before: null, after: null })).toBe(false);
    expect(nextPhase("grading", "completed", { before: null, after: null })).toBe("before");
    expect(cluesOpen("grading", "completed", { before: 3, after: null })).toBe(true);
    expect(nextPhase("grading", "completed", { before: 3, after: null })).toBe("after");
    expect(nextPhase("grading", "completed", { before: 3, after: 4 })).toBeNull();
  });

  it("채점할 수 없으면 확신을 받지 않고 단서를 보여 준다 (채점 완료 뒤 영영 가려지지 않게)", () => {
    expect(cluesOpen("graded", "completed", { before: null, after: null })).toBe(true);
    expect(nextPhase("graded", "completed", { before: null, after: null })).toBeNull();
    expect(cluesOpen("open", "followup", { before: null, after: null })).toBe(true);
  });
});

describe("recordConfidenceCore", () => {
  it("전은 가장 최근 채점 기록 줄에, 후는 전을 적은 줄에", async () => {
    const a = fakeRepo({ latest: 12 });
    expect(await recordConfidenceCore({ attemptId: 1, phase: "before", value: 2 }, a.repo)).toEqual({ ok: true });
    expect(a.calls).toEqual(["before 12 2"]);
    const b = fakeRepo({ row: { sessionId: 7, before: 2, after: null }, latest: 12 });
    expect(await recordConfidenceCore({ attemptId: 1, phase: "after", value: 5 }, b.repo)).toEqual({ ok: true });
    expect(b.calls).toEqual(["after 7 5"]);
  });

  it("값은 1~5 정수, 단계는 전·후만", async () => {
    for (const value of [0, 6, 2.5, "3", null]) {
      expect(await recordConfidenceCore({ attemptId: 1, phase: "before", value }, fakeRepo().repo)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(await recordConfidenceCore({ attemptId: 1, phase: "during", value: 3 }, fakeRepo().repo)).toEqual({ ok: false, reason: "invalid" });
    expect(await recordConfidenceCore({ attemptId: 0, phase: "before", value: 3 }, fakeRepo().repo)).toEqual({ ok: false, reason: "invalid" });
  });

  it("안 보이는 응시, 채점할 수 없는 응시", async () => {
    expect(await recordConfidenceCore({ attemptId: 1, phase: "before", value: 3 }, fakeRepo({ visible: false }).repo)).toEqual({ ok: false, reason: "not_found" });
    expect(await recordConfidenceCore({ attemptId: 1, phase: "before", value: 3 }, fakeRepo({ exam: "graded" }).repo)).toEqual({ ok: false, reason: "conflict" });
  });

  it("후는 전 없이 못 적고, 한 번 적으면 고정", async () => {
    expect(await recordConfidenceCore({ attemptId: 1, phase: "after", value: 3 }, fakeRepo().repo)).toEqual({ ok: false, reason: "before_first" });
    const row = { sessionId: 7, before: 2, after: 4 };
    const done = fakeRepo({ row });
    expect(await recordConfidenceCore({ attemptId: 1, phase: "after", value: 3 }, done.repo)).toEqual({ ok: false, reason: "conflict" });
    expect(await recordConfidenceCore({ attemptId: 1, phase: "before", value: 3 }, done.repo)).toEqual({ ok: false, reason: "conflict" });
    expect(done.calls).toEqual([]);
  });

  it("채점 기록이 없거나, 다른 요청이 먼저 적었으면 conflict", async () => {
    expect(await recordConfidenceCore({ attemptId: 1, phase: "before", value: 3 }, fakeRepo({ latest: null }).repo)).toEqual({ ok: false, reason: "conflict" });
    expect(await recordConfidenceCore({ attemptId: 1, phase: "before", value: 3 }, fakeRepo({ raced: true }).repo)).toEqual({ ok: false, reason: "conflict" });
  });
});

describe("confidenceFromSessions", () => {
  it("채점 기록 중 전을 적은 줄의 한 쌍을 고르고, 없으면 둘 다 null", () => {
    expect(
      confidenceFromSessions([
        { stage: "grading", confidence_before: null, confidence_after: null },
        { stage: "grading", confidence_before: 2, confidence_after: 4 },
      ]),
    ).toEqual({ before: 2, after: 4 });
    expect(confidenceFromSessions([{ stage: "setup_once", confidence_before: 3, confidence_after: null }])).toEqual({ before: null, after: null });
    expect(confidenceFromSessions([])).toEqual({ before: null, after: null });
  });

  it("쓰기(confidenceRow)도 같은 줄을 고른다 (줄 번호와 함께)", () => {
    const rows = [
      { id: 5, stage: "grading", confidence_before: null, confidence_after: null },
      { id: 3, stage: "grading", confidence_before: 2, confidence_after: null },
    ];
    expect(confidenceRow(rows)?.id).toBe(3);
    expect(confidenceRow(rows.slice(0, 1))).toBeUndefined();
  });
});
