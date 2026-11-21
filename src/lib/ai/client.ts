// Claude 클라이언트와 ai_calls 기록 만들기. 앱(ai/server.ts)과 Node 스크립트(scripts/lib/common.ts)가 같이 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다 (스크립트가 직접 불러야 한다).
// 서버 열쇠 클라이언트는 여기서 만들지 않는다. 기록할 db는 부르는 쪽이 넘긴다 (서버 규칙 5).

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

import { AI_TIMEOUT_MS } from "../rules";
import type { Database } from "../supabase/database.types";
import { callClaude, type ClaudeDeps, type ClaudeRequest, type ClaudeResult } from "./claude";

/** Claude 호출 하나 (exam-ai 함수들의 deps.call 모양). */
export type ClaudeCall = (req: ClaudeRequest) => Promise<ClaudeResult>;

/**
 * ANTHROPIC_API_KEY로 만든 클라이언트. 시간 제한은 AI_TIMEOUT_MS.
 * 30초 안에서 다시 시도하면 30초를 넘기므로 SDK의 자동 재시도는 끈다. 다시 시도할지는 부르는 쪽이 정한다.
 * missingHint: 열쇠가 없을 때 오류 글 끝에 붙일 안내.
 */
export function createAnthropicClient(missingHint = ""): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error(`ANTHROPIC_API_KEY is not set${missingHint}`);
  return new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
}

/** Claude 호출 기록 한 줄 (callClaude의 deps.log). db는 서버 열쇠 클라이언트. */
export function createAiCallLogger(db: SupabaseClient<Database>): ClaudeDeps["log"] {
  return async (row) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  };
}

/** deps를 묶은 Claude 호출 하나. */
export function bindClaudeCall(deps: ClaudeDeps): ClaudeCall {
  return (req) => callClaude(req, deps);
}
