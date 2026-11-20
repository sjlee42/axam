import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

import { AI_TIMEOUT_MS } from "../rules";
import type { Database, TablesInsert } from "../supabase/database.types";
import { callClaude, type ClaudeRequest, type ClaudeResult } from "./claude";

// 앱 서버가 쓰는 Claude 클라이언트. 열쇠는 ANTHROPIC_API_KEY (서버 환경 변수, 브라우저로 나가지 않는다).
// 시간 제한 30초 안에서 다시 시도하면 30초를 넘기므로 SDK의 자동 재시도는 끈다. 다시 시도할지는 부르는 쪽이 정한다.
// ai_calls 기록은 서버 열쇠 클라이언트를 받아서 쓴다. 그 클라이언트는 여기서 만들지 않는다:
// 서버 열쇠는 학생 모듈·교수 쓰기 모듈에만 두고, 그쪽이 넘긴다 (서버 규칙 5).
let client: Anthropic | null = null;

export function getAnthropicClient(): Anthropic {
  if (!client) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
    client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  }
  return client;
}

/** Claude 호출 기록 한 줄 (callClaude의 deps.log). db는 서버 열쇠 클라이언트. */
export function createAiCallLogger(db: SupabaseClient<Database>) {
  return async (row: TablesInsert<"ai_calls">) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  };
}

/** 앱의 Claude 호출 하나: 위 클라이언트로 부르고 ai_calls에 남긴다. exam-ai 함수들의 deps.call로 넘긴다. */
export function createClaudeCall(db: SupabaseClient<Database>): (req: ClaudeRequest) => Promise<ClaudeResult> {
  const anthropic = getAnthropicClient();
  const log = createAiCallLogger(db);
  return (req) => callClaude(req, { client: anthropic, log });
}
