import "server-only";

import { createClient } from "@supabase/supabase-js";

import { createDemoDb } from "../demo/client";
import { demoActive } from "../demo/config";
import type { AdminDb } from "./admin-db";
import type { Database } from "./database.types";

// 서버 열쇠(secret key) 클라이언트. RLS를 건너뛴다.
// 이 파일은 학생용 모듈(src/lib/student/)과 교수 쓰기 모듈(src/lib/professor/write/)만 불러 쓴다.
// 다른 곳에서 부르면 eslint가 막는다 (eslint.config.mjs).
// 로그인 쿠키를 섞지 않는다: 세션이 붙으면 요청이 그 사용자 권한으로 바뀐다. 그래서 @supabase/ssr이 아니라 createClient를 쓴다.
export function createAdminClient(): AdminDb {
  // 공개 데모(열쇠 없음)·녹화 때는 녹화본 클라이언트 (demo/config.ts)
  if (demoActive()) return createDemoDb() as AdminDb;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY is not set");
  }
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) as AdminDb;
}
