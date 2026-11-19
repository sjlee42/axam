import "server-only";

import type { Database } from "../supabase/database.types";

// 교수 쓰기 (서버 열쇠를 쓰는 두 곳 중 하나, 서버 규칙 5).
// 순서는 늘 같다 (서버 규칙 4): requireProfessor() → 대상 줄이 교수의 로그인 정보로 보이는지 확인 → 보이면 서버 열쇠로 쓴다.
// 보이지 않으면 'not_found'로 돌려준다 (다른 교수의 시험인지 없는 줄인지 구분해 알려 주지 않는다).
// 상태는 change_exam_status·change_attempt_status로만 바꾼다 (서버 규칙 8).
// 화면을 만들 때 그 화면의 쓰기를 여기에 더한다. 아래는 먼저 정해 둔 입출력이다.

type ExamStatus = Database["public"]["Enums"]["exam_status"];

export type ProfessorWriteResult = { ok: true } | { ok: false; reason: "not_found" | "conflict" | "invalid" };

/** 시험 상태 바꾸기. 지금 상태가 from일 때만 바뀐다 (두 번 누르면 두 번째는 'conflict'). */
export async function changeExamStatus(input: { examId: number; from: ExamStatus; to: ExamStatus }): Promise<ProfessorWriteResult> {
  void input;
  throw new Error("not implemented: changeExamStatus (구현순서 C-2)");
}

/** 응시 코드 발급: 서버가 난수 코드(10자 이상)와 가명을 만들고 실명 대응표에 학번을 적는다. 같은 학번은 한 번만 (서버 규칙 7). */
export async function issueAccessCodes(input: {
  examId: number;
  students: { studentNo: string; name?: string }[];
}): Promise<{ ok: true; issued: { pseudonym: string; accessCode: string }[] } | { ok: false; reason: "not_found" | "duplicate_student" }> {
  void input;
  throw new Error("not implemented: issueAccessCodes (구현순서 C-2)");
}

/** 학생별 시간 연장 (잘못 넣었으면 음수로 바로잡는다, 사유 필수). */
export async function addTimeExtension(input: { attemptId: number; seconds: number; reason: string }): Promise<ProfessorWriteResult> {
  void input;
  throw new Error("not implemented: addTimeExtension (구현순서 B-8)");
}

/** 점수 넣기 (넣을 때마다 한 줄, 가장 최근 줄이 지금 점수). */
export async function saveScore(input: { answerId: number; points: number; memo?: string }): Promise<ProfessorWriteResult> {
  void input;
  throw new Error("not implemented: saveScore (구현순서 C-5)");
}
