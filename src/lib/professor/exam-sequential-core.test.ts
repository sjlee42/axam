// 소문항 순서대로 풀기 켬/끔 (exams.sequential_subquestions)
import { describe, expect, it } from "vitest";

import type { ExamStatus } from "../db-enums";
import { examSequentialEditable, setExamSequentialCore, type ExamSequentialRepo } from "./exam-sequential-core";

function fakeRepo(status: ExamStatus | null = "draft", save: "ok" | "locked" = "ok") {
  const saved: unknown[] = [];
  const repo: ExamSequentialRepo = {
    findExam: async (examId) => (examId === 9 && status ? { status } : null),
    save: async (examId, on) => {
      saved.push({ examId, on });
      return save;
    },
  };
  return { repo, saved };
}

describe("setExamSequentialCore", () => {
  it.each([["draft"], ["checking"], ["ready"]] as const)("%s에서는 켜고 끈다", async (status) => {
    const { repo, saved } = fakeRepo(status);
    expect(await setExamSequentialCore({ examId: 9, on: true }, repo)).toEqual({ ok: true, on: true });
    expect(await setExamSequentialCore({ examId: 9, on: false }, repo)).toEqual({ ok: true, on: false });
    expect(saved).toEqual([{ examId: 9, on: true }, { examId: 9, on: false }]);
  });

  it.each([["open"], ["grading"], ["graded"]] as const)("응시를 연 뒤(%s)에는 바꾸지 않는다", async (status) => {
    const { repo, saved } = fakeRepo(status);
    expect(await setExamSequentialCore({ examId: 9, on: true }, repo)).toEqual({ ok: false, reason: "locked" });
    expect(saved).toEqual([]);
    expect(examSequentialEditable(status)).toBe(false);
  });

  it("그사이 응시가 열려 DB가 막으면 locked", async () => {
    const { repo } = fakeRepo("ready", "locked");
    expect(await setExamSequentialCore({ examId: 9, on: true }, repo)).toEqual({ ok: false, reason: "locked" });
  });

  it("안 보이는 시험이면 not_found", async () => {
    const { repo } = fakeRepo();
    expect(await setExamSequentialCore({ examId: 8, on: true }, repo)).toEqual({ ok: false, reason: "not_found" });
  });

  it.each([[{ examId: 9 }], [{ examId: 9, on: "true" }], [{ examId: "9", on: true }], [null]])("모양이 틀린 요청 %j는 invalid", async (input) => {
    const { repo, saved } = fakeRepo();
    expect(await setExamSequentialCore(input as never, repo)).toEqual({ ok: false, reason: "invalid" });
    expect(saved).toEqual([]);
  });
});
