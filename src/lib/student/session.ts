import "server-only";

import type { Database } from "../supabase/database.types";

// 학생 세션 (구현순서 B-1). 학생에게는 계정이 없다. 응시 코드로 들어오면 서명 쿠키를 준다.
//
// 서버 규칙
//   1. 어느 응시인지는 이 쿠키에서만 꺼낸다. 요청 본문·주소의 응시 번호·답안 칸 번호는 쓰지 않는다.
//   6. 들어올 때마다 attempts.session_no를 1 올리고 쿠키에 넣는다. 요청마다 쿠키 번호와 DB 번호가 다르면 받지 않는다
//      (같은 코드로 다른 곳에서 들어오면 먼저 있던 브라우저가 끊긴다).
// 쿠키: httpOnly, secure, sameSite=lax, 서명은 STUDENT_SESSION_SECRET (HMAC). 쿠키에는 응시 번호와 입장 번호만 담는다.

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];
type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export const STUDENT_COOKIE = "axam_student";

/** 서버 안에서만 쓰는 응시 정보. attemptId는 쿠키에서 온 값이다. 학생 화면으로 그대로 내보내지 않는다. */
export type StudentSession = {
  readonly attemptId: number;
  readonly examId: number;
  readonly sessionNo: number;
  readonly pseudonym: string;
  readonly status: AttemptStatus;
  readonly language: ExamLanguage | null;
  readonly startedAt: Date | null;
  readonly followupStartedAt: Date | null;
  /** 응시 마감 (시작 + 시험 시간 + 연장 합). 응시 중이 아니면 null. */
  readonly deadline: Date | null;
};

export type SessionProblem =
  | "no_session" // 쿠키 없음·서명 틀림
  | "replaced" // 다른 곳에서 같은 코드로 들어옴 (입장 번호 다름)
  | "exam_closed"; // 시험이 응시 중이 아님

export class StudentSessionError extends Error {
  constructor(readonly problem: SessionProblem) {
    super(`student session: ${problem}`);
  }
}

export type EnterResult = { ok: true } | { ok: false; reason: "invalid_code" | "exam_closed" | "completed" };

/** 응시 코드로 들어오기: 코드 확인 → 입장 번호 +1 → 서명 쿠키 발급. 서버 함수(Server Action)에서만 부른다. */
export async function enterWithCode(accessCode: string): Promise<EnterResult> {
  void accessCode;
  throw new Error("not implemented: enterWithCode (구현순서 B-1)");
}

/** 쿠키를 확인하고 DB의 지금 값으로 세션을 돌려준다. 없거나 끊겼으면 StudentSessionError. */
export async function requireStudentSession(): Promise<StudentSession> {
  throw new Error("not implemented: requireStudentSession (구현순서 B-1)");
}
