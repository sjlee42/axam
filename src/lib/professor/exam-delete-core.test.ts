import { describe, expect, it } from "vitest";

import type { AttemptStatus } from "../db-enums";
import { attemptHasRecords, deleteExamCore, type ExamDeleteRepo, type DeleteOutcome } from "./exam-delete-core";

function fakeRepo(init: { visible?: boolean; password?: string; outcome?: DeleteOutcome } = {}) {
  const calls: string[] = [];
  const repo: ExamDeleteRepo = {
    async findExam(examId) {
      calls.push(`find ${examId}`);
      return init.visible === false ? null : { status: "draft" };
    },
    async passwordMatches(password) {
      calls.push("password");
      return password === (init.password ?? "right-pass");
    },
    async deleteExam(examId) {
      calls.push(`delete ${examId}`);
      return init.outcome ?? "deleted";
    },
    async removeFiles(examId) {
      calls.push(`files ${examId}`);
    },
  };
  return { repo, calls };
}

describe("deleteExamCore", () => {
  it("비밀번호가 맞으면 시험을 지우고 그다음 자료 파일을 지운다", async () => {
    const { repo, calls } = fakeRepo();
    const r = await deleteExamCore({ examId: 7, password: "right-pass" }, repo);
    expect(r).toEqual({ ok: true });
    expect(calls).toEqual(["find 7", "password", "delete 7", "files 7"]);
  });

  it.each([
    [{ examId: 0, password: "p" }],
    [{ examId: 1.5, password: "p" }],
    [{ examId: "7", password: "p" }],
    [{ examId: 7, password: "" }],
    [{ examId: 7, password: 123 }],
    [{ examId: 7, password: "x".repeat(201) }],
    [null],
  ])("요청 값이 맞지 않으면 아무것도 하지 않는다 (%j)", async (input) => {
    const { repo, calls } = fakeRepo();
    expect(await deleteExamCore(input as never, repo)).toEqual({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
  });

  it("교수에게 안 보이는 시험(남의 시험·없는 시험)은 비밀번호를 확인하기 전에 not_found", async () => {
    const { repo, calls } = fakeRepo({ visible: false });
    expect(await deleteExamCore({ examId: 7, password: "right-pass" }, repo)).toEqual({ ok: false, reason: "not_found" });
    expect(calls).toEqual(["find 7"]);
  });

  it("비밀번호가 틀리면 지우지 않는다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await deleteExamCore({ examId: 7, password: "wrong" }, repo)).toEqual({ ok: false, reason: "wrong_password" });
    expect(calls).not.toContain("delete 7");
  });

  it("응시 기록이 있어 DB가 거부하면 has_attempts, 파일은 그대로 둔다", async () => {
    const { repo, calls } = fakeRepo({ outcome: "has_attempts" });
    expect(await deleteExamCore({ examId: 7, password: "right-pass" }, repo)).toEqual({ ok: false, reason: "has_attempts" });
    expect(calls).not.toContain("files 7");
  });

  it("확인한 사이 시험이 사라졌으면 not_found, 파일은 그대로 둔다", async () => {
    const { repo, calls } = fakeRepo({ outcome: "not_found" });
    expect(await deleteExamCore({ examId: 7, password: "right-pass" }, repo)).toEqual({ ok: false, reason: "not_found" });
    expect(calls).not.toContain("files 7");
  });
});

describe("attemptHasRecords", () => {
  it.each<[AttemptStatus, boolean]>([
    ["issued", false],
    ["entered", false],
    ["in_progress", true],
    ["followup", true],
    ["translation_check", true],
    ["completed", true],
  ])("%s → %s (응시를 시작했으면 기록이 있다)", (status, expected) => {
    expect(attemptHasRecords(status)).toBe(expected);
  });
});
