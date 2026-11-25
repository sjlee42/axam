import { describe, expect, test } from "vitest";

import type { AfterExamResult } from "../after-exam-core";
import type { ExamStatus } from "../db-enums";
import { afterExamPending, runAfterExamCore, type AfterExamRunRepo } from "./after-exam-run-core";

const tally = (done: number, skipped = 0, failed = 0) => ({ done, skipped, failed });
const okResult = (h: number, v: number): AfterExamResult => ({ ok: true, highlights: tally(h), verdicts: tally(v) });

function repo(status: ExamStatus | null, attempts: number[]): AfterExamRunRepo {
  return { findExamStatus: async () => status, listTargetAttempts: async () => attempts };
}

describe("runAfterExamCore", () => {
  test("시험 번호가 이상하면 invalid", async () => {
    expect(await runAfterExamCore({ examId: "1" }, repo("grading", []), async () => okResult(0, 0))).toEqual({ ok: false, reason: "invalid" });
  });

  test("안 보이는 시험이면 not_found", async () => {
    expect(await runAfterExamCore({ examId: 3 }, repo(null, []), async () => okResult(0, 0))).toEqual({ ok: false, reason: "not_found" });
  });

  test("응시 중·채점 중이 아니면 not_now", async () => {
    for (const status of ["draft", "checking", "ready", "graded"] as const) {
      expect(await runAfterExamCore({ examId: 3 }, repo(status, [1]), async () => okResult(1, 1))).toEqual({ ok: false, reason: "not_now" });
    }
  });

  test("대상 응시마다 한 번씩 돌리고 칸·질문 개수를 더한다", async () => {
    const seen: number[] = [];
    const r = await runAfterExamCore({ examId: 3 }, repo("grading", [5, 6, 7]), async (id) => {
      seen.push(id);
      return okResult(id === 6 ? 0 : 3, 1);
    });
    expect([...seen].sort()).toEqual([5, 6, 7]);
    expect(r).toEqual({ ok: true, attempts: 3, highlights: tally(6), verdicts: tally(3), errors: 0 });
  });

  test("응시 하나가 예외로 끝나거나 못 했어도 나머지는 돌리고 errors로 센다", async () => {
    const r = await runAfterExamCore({ examId: 3 }, repo("open", [1, 2, 3]), async (id) => {
      if (id === 1) throw new Error("boom");
      if (id === 2) return { ok: false, reason: "not_completed" };
      return { ok: true, highlights: tally(1, 2, 1), verdicts: tally(0, 1, 0) };
    });
    expect(r).toEqual({ ok: true, attempts: 3, highlights: tally(1, 2, 1), verdicts: tally(0, 1, 0), errors: 2 });
  });

  test("동시에 도는 응시는 concurrency개까지", async () => {
    let running = 0;
    let peak = 0;
    await runAfterExamCore(
      { examId: 3 },
      repo("grading", [1, 2, 3, 4, 5]),
      async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return okResult(1, 1);
      },
      2,
    );
    expect(peak).toBe(2);
  });
});

describe("afterExamPending", () => {
  const row = (over: Partial<Parameters<typeof afterExamPending>[0][number]> = {}) => ({
    completed: true,
    excluded: false,
    answers: [{ highlighted: true, unjudgedQuestion: false }],
    ...over,
  });

  test("하이라이트나 확인 답 일치가 빠진 끝난 응시를 센다", () => {
    expect(
      afterExamPending([
        row(),
        row({ answers: [{ highlighted: false, unjudgedQuestion: false }] }),
        row({ answers: [{ highlighted: true, unjudgedQuestion: true }] }),
      ]),
    ).toBe(2);
  });

  test("회차 응시는 응시 판정이 없으면 센다 (칸마다 하이라이트가 다 있어도)", () => {
    expect(afterExamPending([row({ unjudgedRounds: true }), row({ unjudgedRounds: false })])).toBe(1);
  });

  test("끝나지 않은 응시와 측정에서 뺀 응시는 세지 않는다", () => {
    const missing = [{ highlighted: false, unjudgedQuestion: true }];
    expect(afterExamPending([row({ completed: false, answers: missing }), row({ excluded: true, answers: missing })])).toBe(0);
  });
});
