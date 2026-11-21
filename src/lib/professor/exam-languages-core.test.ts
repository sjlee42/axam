// 시험이 내놓는 응시 외국어 (exams.foreign_languages). 한국어는 늘 내놓는다.
import { describe, expect, it } from "vitest";

import type { ExamStatus } from "../db-enums";
import { examLanguagesEditable, parseOfferedLanguages, setExamLanguagesCore, type ExamLanguagesRepo } from "./exam-languages-core";

function fakeRepo(status: ExamStatus | null = "draft", save: "ok" | "locked" = "ok") {
  const saved: unknown[] = [];
  const repo: ExamLanguagesRepo = {
    findExam: async (examId) => (examId === 9 && status ? { status } : null),
    save: async (examId, languages) => {
      saved.push({ examId, languages });
      return save;
    },
  };
  return { repo, saved };
}

describe("parseOfferedLanguages", () => {
  it("영어·중국어의 부분집합을 영어·중국어 순서로 (비어 있어도 된다: 한국어만 응시)", () => {
    expect(parseOfferedLanguages(["zh", "en"])).toEqual(["en", "zh"]);
    expect(parseOfferedLanguages(["zh"])).toEqual(["zh"]);
    expect(parseOfferedLanguages([])).toEqual([]);
  });

  it.each([["배열이 아님", "en"], ["모르는 언어", ["ja"]], ["한국어", ["ko"]], ["겹침", ["en", "en"]], ["글자가 아닌 값", [1]], ["없음", undefined]])(
    "%s이면 null",
    (_name, value) => {
      expect(parseOfferedLanguages(value)).toBeNull();
    },
  );
});

describe("응시 언어 바꾸기", () => {
  it("응시 열기 전(작성 중·점검 중·준비 완료)에만 바꿀 수 있다", () => {
    expect((["draft", "checking", "ready"] as const).every(examLanguagesEditable)).toBe(true);
    expect((["open", "grading", "graded"] as const).some(examLanguagesEditable)).toBe(false);
  });

  it("저장하고 정리한 값을 돌려준다", async () => {
    const { repo, saved } = fakeRepo("ready");
    expect(await setExamLanguagesCore({ examId: 9, languages: ["zh", "en"] }, repo)).toEqual({ ok: true, languages: ["en", "zh"] });
    expect(saved).toEqual([{ examId: 9, languages: ["en", "zh"] }]);
  });

  it("둘 다 끄면 빈 목록으로 저장한다 (한국어만 응시)", async () => {
    const { repo, saved } = fakeRepo();
    expect(await setExamLanguagesCore({ examId: 9, languages: [] }, repo)).toEqual({ ok: true, languages: [] });
    expect(saved).toEqual([{ examId: 9, languages: [] }]);
  });

  it("응시가 열린 뒤에는 바꾸지 않는다 (학생 응시 언어가 이미 정해졌다)", async () => {
    for (const status of ["open", "grading", "graded"] as const) {
      const { repo, saved } = fakeRepo(status);
      expect(await setExamLanguagesCore({ examId: 9, languages: ["en"] }, repo)).toEqual({ ok: false, reason: "locked" });
      expect(saved).toHaveLength(0);
    }
  });

  it("미리 본 뒤 그사이 응시가 열려 DB가 막으면 locked", async () => {
    const { repo } = fakeRepo("ready", "locked");
    expect(await setExamLanguagesCore({ examId: 9, languages: ["en"] }, repo)).toEqual({ ok: false, reason: "locked" });
  });

  it("보이지 않는 시험은 not_found, 잘못된 값은 시험을 읽지 않고 invalid", async () => {
    expect(await setExamLanguagesCore({ examId: 8, languages: ["en"] }, fakeRepo().repo)).toEqual({ ok: false, reason: "not_found" });
    for (const input of [{ examId: "9", languages: ["en"] }, { examId: 9, languages: ["ko"] }, { examId: 9 }]) {
      const { repo, saved } = fakeRepo();
      let looked = false;
      const find = repo.findExam;
      repo.findExam = async (id) => ((looked = true), find(id));
      expect(await setExamLanguagesCore(input, repo)).toEqual({ ok: false, reason: "invalid" });
      expect(looked).toBe(false);
      expect(saved).toHaveLength(0);
    }
  });
});
