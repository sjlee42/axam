import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../supabase/database.types";
import { bindClaudeCall, createAiCallLogger, createAnthropicClient, type ClaudeCall } from "./client";

// 앱 서버가 쓰는 Claude 클라이언트. 열쇠는 ANTHROPIC_API_KEY (서버 환경 변수, 브라우저로 나가지 않는다).
// 클라이언트 설정(시간 제한, SDK 재시도 끔)과 ai_calls 기록은 ai/client.ts (스크립트와 같이 쓴다).
// ai_calls 기록은 서버 열쇠 클라이언트를 받아서 쓴다. 그 클라이언트는 여기서 만들지 않는다:
// 서버 열쇠는 학생 모듈·교수 쓰기 모듈에만 두고, 그쪽이 넘긴다 (서버 규칙 5).
let client: Anthropic | null = null;

export function getAnthropicClient(): Anthropic {
  if (!client) client = createAnthropicClient();
  return client;
}

/** 앱의 Claude 호출 하나: 위 클라이언트로 부르고 ai_calls에 남긴다. exam-ai 함수들의 deps.call로 넘긴다. */
export function createClaudeCall(db: SupabaseClient<Database>): ClaudeCall {
  return bindClaudeCall({ client: getAnthropicClient(), log: createAiCallLogger(db) });
}
