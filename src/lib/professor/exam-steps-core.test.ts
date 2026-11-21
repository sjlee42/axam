import { describe, expect, test } from "vitest";

import { EXAM_STEPS, examHomeHref, stepHref, stepParamOf, stepProgress, viewingStep } from "./exam-steps-core";

describe("stepHref", () => {
  test("각 단계는 그 단계의 일을 하는 화면으로 간다", () => {
    expect(stepHref(7, "draft")).toBe("/prof/exams/7/setup");
    expect(stepHref(7, "checking")).toBe("/prof/exams/7/leak-check");
    expect(stepHref(7, "ready")).toBe("/prof/exams/7/setup?step=ready#setup-languages");
    expect(stepHref(7, "open")).toBe("/prof/exams/7?step=open#exam-students");
    expect(stepHref(7, "grading")).toBe("/prof/exams/7?step=grading#exam-students");
  });
});

describe("examHomeHref", () => {
  test("시험의 지금 상태 단계 화면으로 간다 (채점 완료는 채점 단계)", () => {
    expect(examHomeHref({ id: 3, status: "draft" })).toBe("/prof/exams/3/setup");
    expect(examHomeHref({ id: 3, status: "checking" })).toBe("/prof/exams/3/leak-check");
    expect(examHomeHref({ id: 3, status: "graded" })).toBe("/prof/exams/3?step=grading#exam-students");
  });
});

describe("viewingStep", () => {
  test("주소의 step이 그 화면이 맡는 단계면 그것을 본다", () => {
    expect(viewingStep("setup", "ready", "draft")).toBe("draft");
    expect(viewingStep("setup", "draft", "ready")).toBe("ready");
    expect(viewingStep("roster", "open", "grading")).toBe("grading");
  });

  test("step이 없거나 그 화면이 맡지 않는 단계면 시험 상태로 정한다", () => {
    expect(viewingStep("setup", "draft", null)).toBe("draft");
    expect(viewingStep("setup", "ready", null)).toBe("ready");
    expect(viewingStep("setup", "checking", "open")).toBe("draft");
    expect(viewingStep("roster", "graded", null)).toBe("grading");
    expect(viewingStep("roster", "draft", null)).toBe("open");
  });

  test("누수 점검 화면은 늘 점검 중 단계다", () => {
    expect(viewingStep("leakCheck", "open", "grading")).toBe("checking");
  });
});

describe("stepProgress", () => {
  test("지금 상태 앞은 past, 지금은 current, 뒤는 future", () => {
    expect(EXAM_STEPS.map((s) => stepProgress(s, "ready"))).toEqual(["past", "past", "current", "future", "future"]);
  });

  test("채점 완료는 채점 단계를 current로 둔다", () => {
    expect(stepProgress("grading", "graded")).toBe("current");
    expect(stepProgress("open", "graded")).toBe("past");
  });
});

describe("stepParamOf", () => {
  test("step이 하나면 그 값, 없거나 여러 개면 null", () => {
    expect(stepParamOf({ step: "ready" })).toBe("ready");
    expect(stepParamOf({})).toBeNull();
    expect(stepParamOf({ step: ["ready", "open"] })).toBeNull();
  });
});
