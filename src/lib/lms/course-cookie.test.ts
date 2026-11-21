import { describe, expect, it } from "vitest";

import { DEMO_COURSES } from "./courses";
import { courseCookieChange, courseFromCookie, frameCourseForExam, isPrefetchRequest } from "./course-cookie";

const fin = DEMO_COURSES[0];

describe("courseCookieChange", () => {
  it("sets the course when entering a course page or its exam list", () => {
    expect(courseCookieChange("/lms/courses/fin-data", undefined)).toEqual({ kind: "set", courseId: "fin-data" });
    expect(courseCookieChange("/lms/courses/bigdata-stat/exam", "fin-data")).toEqual({ kind: "set", courseId: "bigdata-stat" });
  });

  it("keeps the cookie when it already holds the same course", () => {
    expect(courseCookieChange("/lms/courses/fin-data/exam", "fin-data")).toEqual({ kind: "keep" });
  });

  it("ignores unknown course ids", () => {
    expect(courseCookieChange("/lms/courses/nope/exam", "fin-data")).toEqual({ kind: "keep" });
    expect(courseCookieChange("/lms/courses/", undefined)).toEqual({ kind: "keep" });
  });

  it("clears the course on the professor home, the login screens and the LMS dashboard", () => {
    for (const path of ["/prof", "/prof/login", "/lms", "/lms/login"]) {
      expect(courseCookieChange(path, "fin-data")).toEqual({ kind: "clear" });
    }
  });

  it("does nothing on a clearing path when there is no cookie", () => {
    expect(courseCookieChange("/prof", undefined)).toEqual({ kind: "keep" });
  });

  it("keeps the course while moving inside the professor exam screens", () => {
    for (const path of ["/prof/exams/18/setup", "/prof/exams/18", "/prof/exams/new", "/prof/exams/18/attempts/3"]) {
      expect(courseCookieChange(path, "fin-data")).toEqual({ kind: "keep" });
    }
  });
});

describe("courseFromCookie", () => {
  it("returns the course for a known id", () => {
    expect(courseFromCookie("fin-data")).toBe(fin);
  });

  it("returns null for a missing, unknown or odd value", () => {
    expect(courseFromCookie(undefined)).toBeNull();
    expect(courseFromCookie("")).toBeNull();
    expect(courseFromCookie("nope")).toBeNull();
    expect(courseFromCookie("fin-data; x=1")).toBeNull();
    expect(courseFromCookie("a".repeat(500))).toBeNull();
  });
});

describe("frameCourseForExam", () => {
  it("returns the course when the exam title belongs to it", () => {
    expect(frameCourseForExam(fin, "재무 데이터 분석 Final Quiz")).toBe(fin);
  });

  it("returns null when the exam is from another course, has no title, or there is no course", () => {
    expect(frameCourseForExam(fin, "빅데이터통계 중간고사")).toBeNull();
    expect(frameCourseForExam(fin, null)).toBeNull();
    expect(frameCourseForExam(null, "재무데이터분석 기말")).toBeNull();
  });
});

describe("isPrefetchRequest", () => {
  it("spots router prefetches so link prefetching does not move the cookie", () => {
    expect(isPrefetchRequest(new Headers({ "next-router-prefetch": "1" }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ "next-router-segment-prefetch": "/_tree" }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ rsc: "1" }))).toBe(false);
    expect(isPrefetchRequest(new Headers())).toBe(false);
  });
});
