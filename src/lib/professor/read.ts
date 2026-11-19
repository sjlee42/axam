import "server-only";

import { createProfessorClient, type ProfessorClient } from "../supabase/professor";

// 교수 읽기 (구현순서 C-1). 교수의 로그인 정보로만 읽는다 (서버 규칙 3). RLS가 자기 시험만 보여 준다.
// 서버 열쇠를 여기서 쓰지 않는다.

export type Professor = { professorId: string; name: string; client: ProfessorClient };

export class ProfessorAuthError extends Error {
  constructor(readonly problem: "not_logged_in" | "not_professor") {
    super(`professor auth: ${problem}`);
  }
}

/** 로그인한 교수를 돌려준다. 로그인은 됐지만 professors에 없으면 'not_professor'. 사용자 id는 auth.getClaims()의 sub. */
export async function requireProfessor(): Promise<Professor> {
  void createProfessorClient;
  throw new Error("not implemented: requireProfessor (구현순서 C-1)");
}

/** 자기 시험 목록. */
export async function listMyExams(): Promise<{ id: number; title: string; status: string; createdAt: string }[]> {
  throw new Error("not implemented: listMyExams (구현순서 C-1)");
}
