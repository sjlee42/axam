// 응시 코드 발급 (구현순서 C-2, FRD 6절 "입장", 데이터구조 "서버 코드가 꼭 지킬 규칙" 7). next/*·server-only에 기대지 않는다.
//
// - 교수는 학번(필수)과 이름(선택)을 한 줄에 한 명씩 넣는다. 엑셀에서 붙여 넣은 탭, 쉼표 둘 다 받는다.
// - 코드와 가명은 서버가 난수로 만든다. 코드 12자, 가명 "S-" + 6자. 헷갈리는 글자(0·O·1·I·L)는 쓰지 않는다
//   (학생이 손으로 옮겨 친다. 입장 화면은 대문자로 바꿔 비교한다).
// - 넣는 순서를 섞는다: 학생 목록은 발급 순서(번호 순)로 보이므로, 학번 순으로 넣으면 가명 순서로 누구인지 짐작된다.
// - 실명 대응표는 서버만 읽는다(데이터구조 "정하지 않은 것" 1). 그래서 발급 결과(학번·이름·코드)는 발급한 그 화면에서만 보여 주고
//   교수가 파일로 받아 둔다.
import type { Database } from "../supabase/database.types";

type ExamStatus = Database["public"]["Enums"]["exam_status"];

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 12;
export const PSEUDONYM_LENGTH = 6;
export const ROSTER_LIMITS = { students: 500, studentNo: 30, name: 50 } as const;

export type Student = { studentNo: string; name: string };
export type RosterProblem = { line: number; problem: "no_student_no" | "bad_student_no" | "too_long" | "duplicate" } | { line: 0; problem: "empty" | "too_many" };

/** 붙여 넣은 명단 읽기. 빈 줄은 건너뛴다. 학번은 글자·숫자·'-'만. 문제가 있으면 첫 문제를 줄 번호와 함께 (1부터). */
export function parseRoster(text: string): { ok: true; students: Student[] } | { ok: false; problem: RosterProblem } {
  if (typeof text !== "string") return { ok: false, problem: { line: 0, problem: "empty" } };
  const students: Student[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (raw === "") continue;
    const [no = "", ...rest] = raw.split(/\t|,/).map((c) => c.trim());
    const name = rest.filter((c) => c !== "").join(" ");
    const line = i + 1;
    if (no === "") return { ok: false, problem: { line, problem: "no_student_no" } };
    if (!/^[0-9A-Za-z-]+$/.test(no)) return { ok: false, problem: { line, problem: "bad_student_no" } };
    if (no.length > ROSTER_LIMITS.studentNo || name.length > ROSTER_LIMITS.name) return { ok: false, problem: { line, problem: "too_long" } };
    if (seen.has(no)) return { ok: false, problem: { line, problem: "duplicate" } };
    seen.add(no);
    students.push({ studentNo: no, name });
    if (students.length > ROSTER_LIMITS.students) return { ok: false, problem: { line: 0, problem: "too_many" } };
  }
  if (students.length === 0) return { ok: false, problem: { line: 0, problem: "empty" } };
  return { ok: true, students };
}

/** 난수 글자열. randomInt(n)은 0 이상 n 미만의 고른 정수 (앱은 node:crypto.randomInt). */
export function randomString(length: number, randomInt: (n: number) => number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** 순서 섞기 (Fisher–Yates). */
export function shuffled<T>(list: readonly T[], randomInt: (n: number) => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export type IssuedCode = { studentNo: string; name: string; pseudonym: string; accessCode: string };

export type IssueResult =
  | { ok: true; issued: IssuedCode[] }
  | { ok: false; reason: "invalid" | "not_found" | "closed" }
  | { ok: false; reason: "roster"; problem: RosterProblem }
  | { ok: false; reason: "duplicate_student"; studentNo: string };

export type CodesRepo = {
  /** 교수의 로그인 정보로 보이는 시험의 상태. 안 보이면 null. */
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  /**
   * issue_access_codes 한 번 (넣는 순서 그대로). 같은 학번이면 그 학번,
   * 코드·가명이 우연히 겹쳤으면 "collision"(새 난수로 다시), 시험이 그새 채점으로 넘어갔으면 "closed".
   */
  issue(examId: number, rows: IssuedCode[]): Promise<{ ok: true } | { ok: false; duplicate: string } | { ok: false; collision: true } | { ok: false; closed: true }>;
};

const CLOSED: readonly ExamStatus[] = ["grading", "graded"];

/** 발급. 돌려주는 목록은 교수가 넣은 순서다 (나눠 줄 명단). DB에는 섞어서 넣는다. */
export async function issueCodesCore(input: { examId: unknown; roster: unknown }, repo: CodesRepo, randomInt: (n: number) => number): Promise<IssueResult> {
  if (!input || typeof input !== "object") return { ok: false, reason: "invalid" };
  const { examId } = input;
  if (typeof examId !== "number" || !Number.isSafeInteger(examId) || examId <= 0) return { ok: false, reason: "invalid" };
  if (typeof input.roster !== "string") return { ok: false, reason: "invalid" };
  const parsed = parseRoster(input.roster);
  if (!parsed.ok) return { ok: false, reason: "roster", problem: parsed.problem };

  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (CLOSED.includes(exam.status)) return { ok: false, reason: "closed" };

  for (let attempt = 0; attempt < 3; attempt++) {
    const issued = parsed.students.map((s) => ({
      ...s,
      pseudonym: `S-${randomString(PSEUDONYM_LENGTH, randomInt)}`,
      accessCode: randomString(CODE_LENGTH, randomInt),
    }));
    const r = await repo.issue(examId, shuffled(issued, randomInt));
    if (r.ok) return { ok: true, issued };
    if ("duplicate" in r) return { ok: false, reason: "duplicate_student", studentNo: r.duplicate };
    if ("closed" in r) return { ok: false, reason: "closed" };
    // collision: 다시 만든다
  }
  throw new Error("issueCodesCore: random codes collided three times");
}

/** 나눠 줄 명단 CSV (엑셀이 한글을 읽게 BOM을 붙인다). 값에 쉼표·따옴표·줄바꿈이 있으면 따옴표로 감싼다. */
export function issuedCsv(rows: IssuedCode[]): string {
  // 이름이 =·+·-·@로 시작하면 엑셀이 수식으로 읽는다. 앞에 '를 붙여 글로 둔다.
  const cell = (raw: string) => {
    const v = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const lines = [["학번", "이름", "응시 코드", "가명"], ...rows.map((r) => [r.studentNo, r.name, r.accessCode, r.pseudonym])];
  return "﻿" + lines.map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
}
