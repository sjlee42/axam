import "server-only";

import { connection } from "next/server";

import { demoActive, DEMO_PROFESSOR_ID, DEMO_PROFESSOR_NAME } from "../../demo/config";
import { createProfessorClient, type ProfessorClient } from "../../supabase/professor";
import { must } from "../../supabase/must";
import { resolveProfessor, type ProfessorAuthProblem } from "../auth-core";

// 교수 읽기. 기능마다 read/<기능>.ts 한 파일. 교수의 로그인 정보로만 읽는다.
// RLS가 자기 시험만 보여 준다. 서버 열쇠를 여기서 쓰지 않는다. 로그인 세션 갱신은 src/proxy.ts가 한다.

export type Professor = { professorId: string; name: string; client: ProfessorClient };

export class ProfessorAuthError extends Error {
  constructor(readonly problem: ProfessorAuthProblem) {
    super(`professor auth: ${problem}`);
  }
}

/** 로그인한 교수를 돌려준다. 로그인은 됐지만 professors에 없으면 'not_professor'. 사용자 id는 auth.getClaims()의 sub. */
export async function requireProfessor(): Promise<Professor> {
  // 교수 화면은 응시·점수가 바뀌는 대로 보여야 하므로 미리 그리거나 캐시하지 않는다. 로그인 확인이 토큰 만료를 지금 시각과
  // 비교하는데, 이것을 미리 그리기(partialPrefetching)에서 돌리면 Next가 막는다.
  await connection();
  const client = await createProfessorClient();
  // 공개 데모: 로그인 없이 데모 교수로 본다 (클라이언트는 녹화본, 저장은 막힌다).
  if (demoActive()) return { professorId: DEMO_PROFESSOR_ID, name: DEMO_PROFESSOR_NAME, client };
  const result = await resolveProfessor({
    async getUserId() {
      const { data, error } = await client.auth.getClaims();
      if (error || !data?.claims?.sub) return null;
      return data.claims.sub;
    },
    async findProfessor(userId) {
      return must(await client.from("professors").select("name").eq("id", userId).maybeSingle());
    },
  });
  if (!result.ok) throw new ProfessorAuthError(result.problem);
  return { professorId: result.professorId, name: result.name, client };
}
