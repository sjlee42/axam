// 시험 화면 맨 위의 단계 줄 (작성 중 → 점검 중 → 준비 완료 → 응시 중 → 채점). next/*·server-only에 기대지 않는다.
// 단계를 누르면 그 단계의 일을 하는 화면으로 간다. 화면은 셋(문항 설정·누수 점검·학생 목록)이라
// 문항 설정은 작성 중·준비 완료를, 학생 목록은 응시 중·채점을 함께 맡고, 주소의 ?step= 으로 어느 단계를 보는지 가른다.
import type { ExamStatus } from "../db-enums";

/** 단계 줄의 다섯 단계. 채점은 채점 중(grading)과 채점 완료(graded)를 함께 나타낸다. */
export const EXAM_STEPS = ["draft", "checking", "ready", "open", "grading"] as const satisfies readonly ExamStatus[];
export type ExamStep = (typeof EXAM_STEPS)[number];

/** 시험 화면 셋. */
export type ExamScreen = "setup" | "leakCheck" | "roster";

/** 학생 목록 칸의 id (응시 중·채점을 누르면 바로 이 칸으로 간다). */
export const STUDENTS_ANCHOR = "exam-students";
/** 문항 설정의 응시 언어 칸 id (준비 완료의 일: 응시 언어·번역·[응시 열기]). setup-anchors.ts와 같은 값. */
const LANGUAGES_ANCHOR = "setup-languages";

const SCREEN_STEPS: Record<ExamScreen, readonly ExamStep[]> = {
  setup: ["draft", "ready"],
  leakCheck: ["checking"],
  roster: ["open", "grading"],
};

/** 채점 완료를 채점 단계로 합친 지금 단계. */
const stepOf = (status: ExamStatus): ExamStep => (status === "graded" ? "grading" : status);

/** 단계를 누르면 가는 주소. */
export function stepHref(examId: number, step: ExamStep): string {
  const base = `/prof/exams/${examId}`;
  switch (step) {
    case "draft":
      return `${base}/setup`;
    case "checking":
      return `${base}/leak-check`;
    case "ready":
      return `${base}/setup?step=ready#${LANGUAGES_ANCHOR}`;
    case "open":
    case "grading":
      return `${base}?step=${step}#${STUDENTS_ANCHOR}`;
  }
}

/** 시험 목록에서 시험을 누르면 가는 주소: 지금 상태 단계의 화면. */
export function examHomeHref(exam: { id: number; status: ExamStatus }): string {
  return stepHref(exam.id, stepOf(exam.status));
}

/** 화면이 받는 주소 질의 (Next의 searchParams). */
export type SearchParams = Record<string, string | string[] | undefined>;

/** 주소의 ?step= 값. 여러 개거나 없으면 null. */
export function stepParamOf(searchParams: SearchParams): string | null {
  const v = searchParams.step;
  return typeof v === "string" ? v : null;
}

const isStep = (v: string | null): v is ExamStep => v !== null && (EXAM_STEPS as readonly string[]).includes(v);

/**
 * 이 화면에서 지금 보고 있는 단계. 주소의 step이 그 화면이 맡는 단계면 그것, 아니면 시험 상태로 정한다
 * (상태가 그 화면이 맡는 단계면 그 단계, 아니면 그 화면의 첫 단계).
 */
export function viewingStep(screen: ExamScreen, status: ExamStatus, stepParam: string | null): ExamStep {
  const steps = SCREEN_STEPS[screen];
  if (isStep(stepParam) && steps.includes(stepParam)) return stepParam;
  const current = stepOf(status);
  return steps.includes(current) ? current : steps[0];
}

/** 시험 상태에 비춘 단계의 위치: 지난 단계, 지금 단계, 아직 오지 않은 단계. */
export function stepProgress(step: ExamStep, status: ExamStatus): "past" | "current" | "future" {
  const diff = EXAM_STEPS.indexOf(step) - EXAM_STEPS.indexOf(stepOf(status));
  return diff < 0 ? "past" : diff === 0 ? "current" : "future";
}
