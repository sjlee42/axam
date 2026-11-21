import { describe, expect, it } from "vitest";

import { DEMO_COURSES, examsInCourse, findCourse, newExamTitle } from "./courses";

const fin = DEMO_COURSES[0];

describe("findCourse", () => {
  it("returns the course with the given id", () => {
    expect(findCourse("fin-data")?.name).toBe("재무데이터분석");
  });

  it("returns null for an unknown id", () => {
    expect(findCourse("nope")).toBeNull();
  });
});

describe("examsInCourse", () => {
  it("keeps exams whose title contains the course name, ignoring spaces and case", () => {
    const exams = [{ title: "재무데이터분석 Final Quiz" }, { title: "재무 데이터 분석 중간고사" }, { title: "빅데이터통계 중간고사" }];
    expect(examsInCourse(fin, exams).map((e) => e.title)).toEqual(["재무데이터분석 Final Quiz", "재무 데이터 분석 중간고사"]);
  });

  it("returns an empty list when no title matches", () => {
    expect(examsInCourse(fin, [{ title: "통계학개론 기말" }])).toEqual([]);
  });
});

describe("newExamTitle", () => {
  it("starts with the course name so the new exam lands in this course", () => {
    const title = newExamTitle(fin) + "기말고사";
    expect(examsInCourse(fin, [{ title }])).toHaveLength(1);
  });
});
