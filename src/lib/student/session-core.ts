// 학생 세션의 핵심 로직 (구현순서 B-1). DB는 AttemptRepo로 받는다: 앱은 attempt-repo.ts(서버 열쇠), 테스트는 가짜.
// next/*·server-only에 기대지 않는다. 쿠키를 읽고 쓰는 일은 session.ts가 한다.
//
// 입장 (FRD 6절 "입장"): 학생은 학번·이름·시험ID로 들어온다. 명단을 미리 넣지 않고 수업 명단과 맞추지도 않는다.
//   - 그 시험에 그 학번의 응시가 없으면 새로 만든다 (가명은 서버 난수, 학번·이름은 실명 대응표에만).
//   - 있으면 이름이 같을 때(앞뒤 공백·대소문자 무시) 그 응시를 이어 간다. 이름이 다르면 받지 않는다.
//   - 한 시험에 같은 학번의 응시는 하나다 (서버 규칙 7). 동시에 들어와도 DB의 unique가 막고, 막히면 다시 읽어 이어 간다.
//
// 서버 규칙
//   1. 어느 응시인지는 서명된 쿠키에서만 꺼낸다. resolve()는 쿠키 값 말고는 아무것도 받지 않는다.
//   6. 들어올 때마다 입장 번호를 1 올리고 쿠키에 넣는다. 쿠키 번호와 DB 번호가 다르면 replaced.
//   8. 상태는 상태 함수로만 바꾼다 (repo.changeStatus = change_attempt_status).
import type { Database } from "../supabase/database.types";
import { parseExamCode } from "../exam-code";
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
  pseudonym: string;
  status: AttemptStatus;
  sessionNo: number;
  language: ExamLanguage | null;
  startedAt: Date | null;
  followupStartedAt: Date | null;
  durationMinutes: number;
  extensionSeconds: number[];
};

export type CreateAttemptResult =
  | { ok: true; attemptId: number }
  | { ok: false; reason: "closed" | "student_taken" | "pseudonym_taken" };

export type AttemptRepo = {
  /** 시험ID로 시험 찾기 (대소문자를 가리지 않는다). */
  findExamByCode(examCode: string): Promise<{ id: number; status: ExamStatus } | null>;
  /** 그 시험에서 그 학번의 응시와 적힌 이름 (실명 대응표). */
  findByStudent(examId: number, studentNo: string): Promise<{ attemptId: number; name: string | null } | null>;
  /**
   * create_attempt: 응시 줄과 실명 대응표 줄을 한 번에 넣는다. 시험이 응시 중이 아니면 closed,
   * 같은 학번이 그새 들어왔으면 student_taken, 가명이 우연히 겹쳤으면 pseudonym_taken (아무것도 넣지 않았다).
   */
  createAttempt(input: { examId: number; pseudonym: string; studentNo: string; name: string }): Promise<CreateAttemptResult>;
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
  | "replaced" // 다른 곳에서 같은 학번으로 들어옴 (입장 번호 다름)
  | "exam_closed"; // 시험이 응시 중이 아님

export class StudentSessionError extends Error {
  constructor(readonly problem: SessionProblem) {
    super(`student session: ${problem}`);
    this.name = "StudentSessionError";
  }
}

export type EnterFailure = "invalid_student" | "invalid_exam" | "exam_closed" | "completed" | "name_mismatch";
export type EnterResult = { ok: true; cookie: string } | { ok: false; reason: EnterFailure };

export const ENTRY_LIMITS = { studentNo: 30, name: 50 } as const;
export const PSEUDONYM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PSEUDONYM_LENGTH = 6;

/** 같은 순간 여러 곳에서 들어올 때 입장 번호 올리기를 다시 해 보는 횟수. */
const MAX_BUMP_TRIES = 5;
/** 응시 만들기를 다시 해 보는 횟수 (같은 학번이 동시에 들어옴, 가명이 우연히 겹침). */
const MAX_CREATE_TRIES = 3;

/** 학번: 앞뒤 공백을 지우고 대문자로. 글자·숫자·'-'만. */
export function normalizeStudentNo(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const no = input.trim().toUpperCase();
  return no.length <= ENTRY_LIMITS.studentNo && /^[0-9A-Z-]+$/.test(no) ? no : null;
}

/** 이름: 앞뒤 공백을 지운 값 (적어 두는 값). 비거나 너무 길면 null. */
export function normalizeName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = input.normalize("NFC").trim();
  return name.length > 0 && name.length <= ENTRY_LIMITS.name ? name : null;
}

/** 이어 하기의 이름 비교: 앞뒤 공백·대소문자를 가리지 않는다. 적힌 이름이 없으면 맞지 않는 것으로 본다. */
export function sameName(stored: string | null, typed: string): boolean {
  if (stored === null) return false;
  const key = (s: string) => s.normalize("NFC").trim().toLowerCase();
  return key(stored) === key(typed);
}

/** 가명 "S-" + 6자. 헷갈리는 글자(0·O·1·I·L)는 쓰지 않는다. randomInt(n)은 0 이상 n 미만 (앱은 node:crypto.randomInt). */
export function newPseudonym(randomInt: (n: number) => number): string {
  let out = "S-";
  for (let i = 0; i < PSEUDONYM_LENGTH; i++) out += PSEUDONYM_ALPHABET[randomInt(PSEUDONYM_ALPHABET.length)];
  return out;
}

export function createStudentSessions(deps: { repo: AttemptRepo; secret: string; randomInt: (n: number) => number }) {
  const { repo, secret, randomInt } = deps;

  /** 그 학번의 응시 번호. 없으면 만든다. */
  async function findOrCreate(examId: number, studentNo: string, name: string): Promise<{ ok: true; attemptId: number } | { ok: false; reason: EnterFailure }> {
    for (let i = 0; i < MAX_CREATE_TRIES; i++) {
      const found = await repo.findByStudent(examId, studentNo);
      if (found) return sameName(found.name, name) ? { ok: true, attemptId: found.attemptId } : { ok: false, reason: "name_mismatch" };
      const created = await repo.createAttempt({ examId, pseudonym: newPseudonym(randomInt), studentNo, name });
      if (created.ok) return created;
      if (created.reason === "closed") return { ok: false, reason: "exam_closed" };
      // student_taken: 같은 학번이 동시에 들어왔다 → 다시 읽어 이어 간다. pseudonym_taken: 새 가명으로 다시.
    }
    throw new Error(`student session: could not create an attempt for exam ${examId}`);
  }

  async function enter(input: { studentNo: unknown; name: unknown; examCode: unknown }): Promise<EnterResult> {
    const studentNo = normalizeStudentNo(input.studentNo);
    const name = normalizeName(input.name);
    if (!studentNo || !name) return { ok: false, reason: "invalid_student" };
    const examCode = parseExamCode(input.examCode);
    if (!examCode) return { ok: false, reason: "invalid_exam" };

    const exam = await repo.findExamByCode(examCode);
    if (!exam) return { ok: false, reason: "invalid_exam" };
    if (exam.status !== "open") return { ok: false, reason: "exam_closed" };

    const target = await findOrCreate(exam.id, studentNo, name);
    if (!target.ok) return target;

    let row = await repo.findById(target.attemptId);
    if (!row) throw new Error(`student session: attempt ${target.attemptId} vanished`);
    if (row.examStatus !== "open") return { ok: false, reason: "exam_closed" };
    if (row.status === "completed") return { ok: false, reason: "completed" };

    // 처음 들어오면 발급됨 → 입장함. 동시에 들어와 이미 바뀌었으면 false지만 그대로 간다.
    if (row.status === "issued") await repo.changeStatus(row.id, "issued", "entered");

    for (let i = 0; i < MAX_BUMP_TRIES; i++) {
      if (await repo.bumpSessionNo(row.id, row.sessionNo)) {
        return { ok: true, cookie: signStudentCookie({ attemptId: row.id, sessionNo: row.sessionNo + 1 }, secret) };
      }
      row = await repo.findById(row.id);
      if (!row) throw new Error(`student session: attempt ${target.attemptId} vanished`);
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
