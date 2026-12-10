import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { demoActive, DEMO_PROFESSOR_NAME, DEMO_ROLE_COOKIE, DEMO_STUDENT, parseDemoRole } from "../demo/config";
import { createProfessorClient } from "../supabase/professor";
import { must } from "../supabase/must";
import { resolveLmsViewer, type LmsViewer } from "./login-core";

// 시연용 LMS에 로그인한 사람 (교수 또는 학생). 교수·학생 모두 Supabase 로그인 쿠키로 들어온다.
// 교수인지는 professors 줄로, 학생인지는 서버 열쇠로만 쓰는 app_metadata로 가린다 (학생이 스스로 고칠 수 없다).

export const LMS_LOGIN_PATH = "/lms/login";

export async function getLmsViewer(): Promise<LmsViewer | null> {
  // 로그인 확인이 토큰 만료를 지금 시각과 비교하므로 미리 그리지 않는다 (requireProfessor와 같다).
  await connection();
  if (demoActive()) {
    // 공개 데모: 첫 화면에서 고른 역할 쿠키로 들어온다.
    const role = parseDemoRole((await cookies()).get(DEMO_ROLE_COOKIE)?.value);
    if (role === "professor") return { role, name: DEMO_PROFESSOR_NAME };
    if (role === "student") return { role, ...DEMO_STUDENT };
    return null;
  }
  const client = await createProfessorClient();
  const { data, error } = await client.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;
  const professor = must(await client.from("professors").select("name").eq("id", claims.sub).maybeSingle());
  return resolveLmsViewer(professor, claims.app_metadata as Record<string, unknown> | undefined);
}

/** 로그인 안 됐거나 교수·학생이 아니면 LMS 로그인 화면으로. */
export async function requireLmsViewer(): Promise<LmsViewer> {
  const viewer = await getLmsViewer();
  if (!viewer) redirect(demoActive() ? "/" : LMS_LOGIN_PATH);
  return viewer;
}
