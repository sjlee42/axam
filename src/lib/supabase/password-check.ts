import "server-only";

import { createClient } from "@supabase/supabase-js";

import type { Database } from "./database.types";

// 비밀번호 다시 확인 (시험 지우기처럼 되돌릴 수 없는 일 앞에서). 공개 열쇠 + 쿠키 없는 클라이언트로 한 번 로그인해 본다.
// 교수의 로그인 쿠키(createProfessorClient)를 쓰지 않는다: 거기서 로그인하면 지금 세션이 바뀐다.
// 확인용 세션은 바로 그 세션만 끝낸다 (scope: local. global이면 교수의 다른 로그인까지 끊긴다).

/** 비밀번호가 틀렸을 때 Supabase Auth가 주는 코드. 다른 실패(요청 제한·장애)는 예외로 올린다. */
const INVALID_CREDENTIALS = "invalid_credentials";

/** email·password로 로그인되고, 그 사용자가 userId이면 true. */
export async function passwordBelongsTo(userId: string, email: string, password: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set");
  }
  const probe = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await probe.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === INVALID_CREDENTIALS) return false;
    throw new Error(`password check: ${error.code ?? error.message}`);
  }
  const { error: signOutError } = await probe.auth.signOut({ scope: "local" });
  if (signOutError) console.error("password check: sign out of probe session failed", signOutError.message);
  return data.user?.id === userId;
}
