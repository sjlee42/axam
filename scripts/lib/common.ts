// scripts 공통: 원격 DB 연결(서버 열쇠), Claude 클라이언트와 ai_calls 기록, 시드 시험 제목.
// 실행은 pnpm exec tsx --env-file=.env.local scripts/<스크립트>.ts. 열쇠 값은 찍지 않는다.
import { createClient } from "@supabase/supabase-js";

import type { ClaudeDeps } from "../../src/lib/ai/claude";
import { createAiCallLogger, createAnthropicClient } from "../../src/lib/ai/client";
import type { AdminDb } from "../../src/lib/supabase/admin-db";
import type { Database } from "../../src/lib/supabase/database.types";

/** seed.sql이 만든 개발용 시드 시험의 제목. 시험 번호를 주지 않은 스크립트는 이 시험을 쓴다. */
export const SEED_TITLE = "[개발] 시범 시험 (대체 문항: 페이브릿지)";

const ENV_HINT = " (--env-file=.env.local)";

export type Db = AdminDb;

/**
 * 서버 열쇠 클라이언트 (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY). 앱의 supabase/admin.ts와 같은 설정이다.
 * admin.ts는 server-only라 스크립트가 부를 수 없고, 서버 열쇠를 만드는 순수 파일을 따로 두면 eslint의 admin 제한(서버 규칙 5)을 비켜 가므로 여기에 둔다.
 */
export function connect(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error(`NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY is not set${ENV_HINT}`);
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) as AdminDb;
}

/**
 * callClaude의 deps: 앱과 같은 설정의 Claude 클라이언트(src/lib/ai/client.ts)와 ai_calls 기록 한 줄.
 * 긴 호출은 요청에 timeoutMs를 준다. 호출 함수 하나로 쓰려면 bindClaudeCall(connectClaude(db)).
 */
export function connectClaude(db: Db): ClaudeDeps {
  return { client: createAnthropicClient(ENV_HINT), log: createAiCallLogger(db) };
}
