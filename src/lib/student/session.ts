import "server-only";

import { randomInt } from "node:crypto";

import { cookies } from "next/headers";
import { connection } from "next/server";

import { demoActive, DEMO_ATTEMPT_ID } from "../demo/config";
import { createAdminClient } from "../supabase/admin";
import { createAttemptRepo } from "./attempt-repo";
import { createStudentSessions, StudentSessionError, type EnterResult, type StudentSession } from "./session-core";

// 학생 세션. 학생에게는 계정이 없다. 학번·이름·시험ID로 들어오면 서명 쿠키를 준다.
// 판단은 session-core.ts가 하고, 이 파일은 쿠키를 읽고 쓰고 서버 열쇠 DB를 붙이기만 한다.
//
// 서버 규칙
//   - 어느 응시인지는 이 쿠키에서만 꺼낸다. 요청 본문·주소의 응시 번호·답안 칸 번호는 쓰지 않는다.
//   - 들어올 때마다 attempts.session_no를 1 올리고 쿠키에 넣는다. 요청마다 쿠키 번호와 DB 번호가 다르면 받지 않는다
//      (같은 학번·이름으로 다른 곳에서 들어오면 먼저 있던 브라우저가 끊긴다).
// 쿠키: httpOnly, secure(배포), sameSite=lax, 서명은 STUDENT_SESSION_SECRET (HMAC). 쿠키에는 응시 번호와 입장 번호만 담는다.

export type { SessionProblem, StudentSession } from "./session-core";
export { StudentSessionError } from "./session-core";

/** 화면으로 돌려줄 입장 결과. 서명 쿠키 값은 httpOnly 쿠키로만 보내고 여기에는 넣지 않는다 (브라우저 JS에 보이지 않게). */
export type StudentEnterResult = { ok: true } | Extract<EnterResult, { ok: false }>;

export const STUDENT_COOKIE = "axam_student";

/** 시험 하루를 넉넉히 덮는다. 시험이 닫히거나 다시 들어오면 그 전에 무효가 된다. */
const COOKIE_MAX_AGE_SECONDS = 12 * 60 * 60;

function sessions() {
  const secret = process.env.STUDENT_SESSION_SECRET;
  if (!secret) throw new Error("STUDENT_SESSION_SECRET is not set");
  return createStudentSessions({ repo: createAttemptRepo(createAdminClient()), secret, randomInt });
}

/** 학번·이름·시험ID로 들어오기: 응시 찾기(없으면 만들기) → 입장 번호 +1 → 서명 쿠키 발급. 서버 함수(Server Action)에서만 부른다. */
export async function enterExam(input: { studentNo: string; name: string; examCode: string }): Promise<StudentEnterResult> {
  const result = await sessions().enter(input);
  if (!result.ok) return result;
  (await cookies()).set(STUDENT_COOKIE, result.cookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
  return { ok: true };
}

/** 쿠키를 확인하고 DB의 지금 값으로 세션을 돌려준다. 없거나 끊겼으면 StudentSessionError. */
export async function requireStudentSession(): Promise<StudentSession> {
  if (demoActive()) return demoStudentSession();
  const value = (await cookies()).get(STUDENT_COOKIE)?.value;
  return sessions().resolve(value);
}

/**
 * 공개 데모의 학생 세션: 끝난 응시(DEMO_ATTEMPT_ID)를 "응시 중"으로 보여 준다. 시작 20분 뒤(45분 시험이면 25분 남음).
 * 저장은 녹화본 클라이언트가 막으므로 화면에서는 저장 실패로 보인다.
 */
async function demoStudentSession(): Promise<StudentSession> {
  await connection(); // 남은 시간을 요청 시각으로 센다 (미리 그리지 않는다)
  const row = await createAttemptRepo(createAdminClient()).findById(DEMO_ATTEMPT_ID);
  if (!row) throw new StudentSessionError("no_session");
  const now = Date.now();
  return {
    attemptId: row.id,
    examId: row.examId,
    sessionNo: row.sessionNo,
    pseudonym: row.pseudonym,
    status: "in_progress",
    language: row.language ?? "ko",
    startedAt: new Date(now - 20 * 60_000),
    followupStartedAt: null,
    deadline: new Date(now + 25 * 60_000), // 45분 시험의 20분째. 새로 열 때마다 다시 센다
  };
}
