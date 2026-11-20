import { describe, expect, it } from "vitest";

import { CODE_ALPHABET, CODE_LENGTH, issueCodesCore, issuedCsv, parseRoster, shuffled, type CodesRepo, type IssuedCode } from "./codes-core";

/** 정해진 순서로 도는 가짜 난수 (테스트 결과가 매번 같게). */
function seq(start = 0) {
  let i = start;
  return (n: number) => i++ % n;
}

describe("parseRoster", () => {
  it("탭·쉼표로 나눈 학번과 이름, 빈 줄은 건너뜀", () => {
    expect(parseRoster("20260001\t김가천\n\n20260002, 이AX\n20260003\n")).toEqual({
      ok: true,
      students: [
        { studentNo: "20260001", name: "김가천" },
        { studentNo: "20260002", name: "이AX" },
        { studentNo: "20260003", name: "" },
      ],
    });
  });

  it("문제는 줄 번호와 함께", () => {
    expect(parseRoster("")).toEqual({ ok: false, problem: { line: 0, problem: "empty" } });
    expect(parseRoster("20260001\n,이름만")).toEqual({ ok: false, problem: { line: 2, problem: "no_student_no" } });
    expect(parseRoster("2026 0001")).toEqual({ ok: false, problem: { line: 1, problem: "bad_student_no" } });
    expect(parseRoster("20260001\n20260001")).toEqual({ ok: false, problem: { line: 2, problem: "duplicate" } });
    expect(parseRoster("1".repeat(31))).toEqual({ ok: false, problem: { line: 1, problem: "too_long" } });
    expect(parseRoster(Array.from({ length: 501 }, (_, i) => String(i)).join("\n"))).toEqual({ ok: false, problem: { line: 0, problem: "too_many" } });
  });
});

describe("shuffled", () => {
  it("같은 원소, 원본은 그대로", () => {
    const list = [1, 2, 3, 4];
    const s = shuffled(list, seq(1));
    expect([...s].sort()).toEqual([1, 2, 3, 4]);
    expect(list).toEqual([1, 2, 3, 4]);
  });
});

function fakeRepo(results: Awaited<ReturnType<CodesRepo["issue"]>>[] = [{ ok: true }], status: "draft" | "open" | "grading" | null = "open") {
  const calls: IssuedCode[][] = [];
  const repo: CodesRepo = {
    async findExam() {
      return status === null ? null : { status };
    },
    async issue(examId, rows) {
      calls.push(rows);
      return results[Math.min(calls.length - 1, results.length - 1)];
    },
  };
  return { repo, calls };
}

describe("issueCodesCore", () => {
  it("12자 코드와 S- 가명을 만들고, 넣는 순서는 섞되 돌려주는 목록은 넣은 순서", async () => {
    const { repo, calls } = fakeRepo();
    const r = await issueCodesCore({ examId: 3, roster: "1\n2\n3" }, repo, seq(7));
    if (!r.ok) throw new Error("expected ok");
    expect(r.issued.map((x) => x.studentNo)).toEqual(["1", "2", "3"]);
    for (const x of r.issued) {
      expect(x.accessCode).toHaveLength(CODE_LENGTH);
      expect([...x.accessCode].every((c) => CODE_ALPHABET.includes(c))).toBe(true);
      expect(x.pseudonym).toMatch(/^S-[A-Z2-9]{6}$/);
    }
    expect(calls[0].map((x) => x.studentNo).sort()).toEqual(["1", "2", "3"]);
  });

  it("헷갈리는 글자(0·O·1·I·L)는 쓰지 않는다", () => {
    expect(CODE_ALPHABET).not.toMatch(/[0O1IL]/);
  });

  it("같은 학번이면 그 학번, 채점으로 넘어간 시험은 closed", async () => {
    expect(await issueCodesCore({ examId: 3, roster: "1" }, fakeRepo([{ ok: false, duplicate: "1" }]).repo, seq())).toEqual({
      ok: false,
      reason: "duplicate_student",
      studentNo: "1",
    });
    expect(await issueCodesCore({ examId: 3, roster: "1" }, fakeRepo([{ ok: true }], "grading").repo, seq())).toEqual({ ok: false, reason: "closed" });
    expect(await issueCodesCore({ examId: 3, roster: "1" }, fakeRepo([{ ok: false, closed: true }]).repo, seq())).toEqual({ ok: false, reason: "closed" });
  });

  it("코드가 우연히 겹치면 새로 만들어 다시 넣는다", async () => {
    const { repo, calls } = fakeRepo([{ ok: false, collision: true }, { ok: true }]);
    const r = await issueCodesCore({ examId: 3, roster: "1" }, repo, seq());
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0][0].accessCode).not.toBe(calls[1][0].accessCode);
  });

  it("명단 문제, 안 보이는 시험, 잘못된 입력", async () => {
    expect(await issueCodesCore({ examId: 3, roster: "" }, fakeRepo().repo, seq())).toEqual({ ok: false, reason: "roster", problem: { line: 0, problem: "empty" } });
    expect(await issueCodesCore({ examId: 3, roster: "1" }, fakeRepo([{ ok: true }], null).repo, seq())).toEqual({ ok: false, reason: "not_found" });
    expect(await issueCodesCore({ examId: 0, roster: "1" }, fakeRepo().repo, seq())).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("issuedCsv", () => {
  it("BOM, 머리줄, 쉼표가 든 이름은 따옴표, 수식처럼 시작하는 이름은 '를 붙인다", () => {
    const csv = issuedCsv([
      { studentNo: "1", name: "김, 가천", accessCode: "ABCDEFGHJKMN", pseudonym: "S-AAAAAA" },
      { studentNo: "2", name: "=HYPERLINK()", accessCode: "BCDEFGHJKMNP", pseudonym: "S-BBBBBB" },
    ]);
    expect(csv.startsWith("﻿학번,이름,응시 코드,가명\r\n")).toBe(true);
    expect(csv).toContain('1,"김, 가천",ABCDEFGHJKMN,S-AAAAAA');
    expect(csv).toContain("2,'=HYPERLINK(),BCDEFGHJKMNP,S-BBBBBB");
  });
});
