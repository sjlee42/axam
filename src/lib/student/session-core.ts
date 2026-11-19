// 학생 세션의 핵심 로직 (구현순서 B-1). DB는 AttemptRepo로 받는다: 앱은 attempt-repo.ts(서버 열쇠), 테스트는 가짜.
// next/*·server-only에 기대지 않는다. 쿠키를 읽고 쓰는 일은 session.ts가 한다.
//
// 서버 규칙
//   1. 어느 응시인지는 서명된 쿠키에서만 꺼낸다. resolve()는 쿠키 값 말고는 아무것도 받지 않는다.
//   6. 들어올 때마다 입장 번호를 1 올리고 쿠키에 넣는다. 쿠키 번호와 DB 번호가 다르면 replaced.
//   8. 상태는 상태 함수로만 바꾼다 (repo.changeStatus = change_attempt_status).
import type { Database } from "../supabase/database.types";
import { attemptDeadline } from "../rules";
import { signStudentCookie, verifyStudentCookie } from "./cookie";

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];
type ExamStatus = Database["public"]["Enums"]["exam_status"];
type ExamLanguage = Database["public"]["Enums"]["exam_language"];

/** 세션 판단에 필요한 응시 한 줄 + 그 시험의 상태·시간 + 시간 연장 목록. */
export type AttemptRecord = {
  id: number;
  examId: number;
  examStatus: ExamStatus;
  accessCode: string;
  pseudonym: string;
  status: AttemptStatus;
  sessionNo: number;
  language: ExamLanguage | null;
  startedAt: Date | null;
  followupStartedAt: Date | null;
  durationMinutes: number;
  extensionSeconds: number[];
};

export type AttemptRepo = {
  findByCode(accessCode: string): Promise<AttemptRecord | null>;
  findById(attemptId: number): Promise<AttemptRecord | null>;
  /** 입장 번호가 지금 from일 때만 from + 1로 올린다. 올렸으면 true. */
  bumpSessionNo(attemptId: number, from: number): Promise<boolean>;
  /** change_attempt_status. 지금 상태가 from일 때만 바뀌고, 바뀌었으면 true. */
  changeStatus(attemptId: number, from: AttemptStatus, to: AttemptStatus): Promise<boolean>;
};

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
  /** 응시 마감 (시작 + 시험 시간 + 연장 합). 응시 중이 아니면 null. 확인 질문 마감은 rules.followupDeadline. */
  readonly deadline: Date | null;
};

export type SessionProblem =
  | "no_session" // 쿠키 없음·서명 틀림·응시 없음
  | "replaced" // 다른 곳에서 같은 코드로 들어옴 (입장 번호 다름)
  | "exam_closed"; // 시험이 응시 중이 아님

export class StudentSessionError extends Error {
  constructor(readonly problem: SessionProblem) {
    super(`student session: ${problem}`);
    this.name = "StudentSessionError";
  }
}

export type EnterResult =
  | { ok: true; cookie: string }
  | { ok: false; reason: "invalid_code" | "exam_closed" | "completed" };

/** 같은 순간 여러 곳에서 들어올 때 입장 번호 올리기를 다시 해 보는 횟수. */
const MAX_BUMP_TRIES = 5;

export function normalizeAccessCode(input: string): string {
  return input.trim().toUpperCase();
}

export function createStudentSessions(deps: { repo: AttemptRepo; secret: string }) {
  const { repo, secret } = deps;

  async function enter(accessCode: string): Promise<EnterResult> {
    const code = normalizeAccessCode(accessCode);
    if (!code) return { ok: false, reason: "invalid_code" };

    let row = await repo.findByCode(code);
    if (!row) return { ok: false, reason: "invalid_code" };
    if (row.examStatus !== "open") return { ok: false, reason: "exam_closed" };
    if (row.status === "completed") return { ok: false, reason: "completed" };

    // 처음 들어오면 발급됨 → 입장함. 동시에 들어와 이미 바뀌었으면 false지만 그대로 간다.
    if (row.status === "issued") await repo.changeStatus(row.id, "issued", "entered");

    for (let i = 0; i < MAX_BUMP_TRIES; i++) {
      if (await repo.bumpSessionNo(row.id, row.sessionNo)) {
        return { ok: true, cookie: signStudentCookie({ attemptId: row.id, sessionNo: row.sessionNo + 1 }, secret) };
      }
      row = await repo.findById(row.id);
      if (!row) return { ok: false, reason: "invalid_code" };
    }
    throw new Error(`student session: could not bump session_no for attempt ${row.id}`);
  }

  async function resolve(cookieValue: string | undefined): Promise<StudentSession> {
    const payload = verifyStudentCookie(cookieValue, secret);
    if (!payload) throw new StudentSessionError("no_session");

    const row = await repo.findById(payload.attemptId);
    if (!row) throw new StudentSessionError("no_session");
    if (row.sessionNo !== payload.sessionNo) throw new StudentSessionError("replaced");
    if (row.examStatus !== "open") throw new StudentSessionError("exam_closed");

    const deadline =
      row.status === "in_progress" && row.startedAt
        ? attemptDeadline(row.startedAt, row.durationMinutes, row.extensionSeconds)
        : null;

    return {
      attemptId: row.id,
      examId: row.examId,
      sessionNo: row.sessionNo,
      pseudonym: row.pseudonym,
      status: row.status,
      language: row.language,
      startedAt: row.startedAt,
      followupStartedAt: row.followupStartedAt,
      deadline,
    };
  }

  return { enter, resolve };
}
