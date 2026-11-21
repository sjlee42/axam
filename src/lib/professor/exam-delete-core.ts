// 시험 삭제 판단 (교수의 휴지통 버튼). 순수 파일이다. DB·Storage·로그인은 write/exams.ts가 repo로 넘긴다.
// 정한 것 (2026-11-21, FRD 11절 "기록은 쌓기만 한다"와 맞춤): 응시를 시작한 학생이 없는 시험만 완전히 지운다.
// 응시 기록이 있으면 DB(delete_exam)가 거부한다. 화면은 attemptHasRecords로 버튼을 미리 막아 둔다.

import type { AttemptStatus, ExamStatus } from "../db-enums";
import { isPositiveInt } from "../ids";

/** 로그인 칸과 같은 비밀번호 길이 상한 (auth-core). */
const MAX_PASSWORD = 200;

export type DeleteExamReason = "invalid" | "not_found" | "wrong_password" | "has_attempts";
export type DeleteExamResult = { ok: true } | { ok: false; reason: DeleteExamReason };

/** delete_exam의 결과. 남의 시험·사라진 시험은 not_found, 응시 기록이 있으면 has_attempts. */
export type DeleteOutcome = "deleted" | "not_found" | "has_attempts";

export type ExamDeleteRepo = {
  /** 교수의 로그인 정보로 보이는 시험 (남의 시험·없는 시험이면 null). */
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  /** 로그인한 교수 본인의 비밀번호가 맞는지 (서버가 다시 확인한다). */
  passwordMatches(password: string): Promise<boolean>;
  /** 시험과 딸린 줄을 한 트랜잭션으로 지운다. */
  deleteExam(examId: number): Promise<DeleteOutcome>;
  /** 근거 자료 파일 지우기. DB에서 지운 뒤에 부른다 (파일만 남는 것은 괜찮지만, 줄만 남고 파일이 없으면 안 된다). */
  removeFiles(examId: number): Promise<void>;
};

/** 시작한 응시인지 (입장 전·입장은 학생 기록이 없다). delete_exam의 started_at 검사와 같은 뜻이다. */
export function attemptHasRecords(status: AttemptStatus): boolean {
  return status !== "issued" && status !== "entered";
}

const isPassword = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_PASSWORD;

export async function deleteExamCore(input: { examId: unknown; password: unknown }, repo: ExamDeleteRepo): Promise<DeleteExamResult> {
  if (!input || !isPositiveInt(input.examId) || !isPassword(input.password)) return { ok: false, reason: "invalid" };
  const { examId, password } = input;
  if (!(await repo.findExam(examId))) return { ok: false, reason: "not_found" };
  if (!(await repo.passwordMatches(password))) return { ok: false, reason: "wrong_password" };
  const outcome = await repo.deleteExam(examId);
  if (outcome !== "deleted") return { ok: false, reason: outcome };
  await repo.removeFiles(examId);
  return { ok: true };
}
