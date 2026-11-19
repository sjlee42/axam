import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { AI_TIMEOUT_MS } from "../rules";

// 앱 서버가 쓰는 Claude 클라이언트. 열쇠는 ANTHROPIC_API_KEY (서버 환경 변수, 브라우저로 나가지 않는다).
// 시간 제한 30초 안에서 다시 시도하면 30초를 넘기므로 SDK의 자동 재시도는 끈다. 다시 시도할지는 부르는 쪽이 정한다.
// ai_calls 기록(deps.log)은 여기서 만들지 않는다: 서버 열쇠는 학생 모듈·교수 쓰기 모듈에만 둔다 (서버 규칙 5).
let client: Anthropic | null = null;

export function getAnthropicClient(): Anthropic {
  if (!client) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
    client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  }
  return client;
}
