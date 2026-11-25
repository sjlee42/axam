// 소문항 순서대로 풀기 켬/끔 (exams.sequential_subquestions, 마이그레이션 subquestion_order). next/*·server-only에 기대지 않는다.
//
// - 켜면 학생은 소문항을 시험 순서대로 하나씩 풀고 [이 소문항 내기]로 잠근 뒤 다음으로 간다 (student/sequential.ts).
// - 기본은 끔. 바꿀 수 있는 때는 응시 언어와 같다: 응시 열기 전(작성 중·점검 중·준비 완료). DB 트리거도 막는다.
import type { ExamStatus } from "../db-enums";
import { isPositiveInt } from "../ids";
import { examLanguagesEditable } from "./exam-languages-core";

/** 순서대로 풀기를 바꿀 수 있는 상태인가 (응시 열기 전, 응시 언어와 같다). */
export const examSequentialEditable = (status: ExamStatus): boolean => examLanguagesEditable(status);

export type ExamSequentialRepo = {
  /** 교수의 로그인 정보로 보이는 시험. 안 보이면 null. */
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  /** sequential_subquestions를 바꾼다. 그사이 응시가 열려 DB 트리거가 막으면 "locked". */
  save(examId: number, on: boolean): Promise<"ok" | "locked">;
};

export type SetExamSequentialResult = { ok: true; on: boolean } | { ok: false; reason: "invalid" | "not_found" | "locked" };

export async function setExamSequentialCore(input: { examId: unknown; on?: unknown }, repo: ExamSequentialRepo): Promise<SetExamSequentialResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.examId) || typeof input.on !== "boolean") return { ok: false, reason: "invalid" };
  const exam = await repo.findExam(input.examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (!examSequentialEditable(exam.status)) return { ok: false, reason: "locked" };
  if ((await repo.save(input.examId, input.on)) === "locked") return { ok: false, reason: "locked" };
  return { ok: true, on: input.on };
}
