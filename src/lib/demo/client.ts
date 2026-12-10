import "server-only";

import { createClient } from "@supabase/supabase-js";

import type { Database } from "../supabase/database.types";
import { isDemo } from "./config";
import { recordingFetch, replayFetch } from "./fetch";

// 데모·녹화 때 교수 읽기와 서버 열쇠 자리에 함께 쓰는 DB 클라이언트.
// 데모: 주소·열쇠가 없으므로 가짜 주소에 재생 fetch를 끼운다 (밖으로 나가는 요청 없음).
// 녹화: 실제 주소와 서버 열쇠로 읽는다 (RLS를 건너뛰므로 다른 시험은 fetch-core.transformBody가 걸러 낸다).
export function createDemoDb() {
  const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
  if (isDemo()) {
    return createClient<Database>("https://demo.invalid", "demo", { auth, global: { fetch: replayFetch } });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("녹화에는 NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY가 필요하다");
  return createClient<Database>(url, key, { auth, global: { fetch: recordingFetch } });
}
