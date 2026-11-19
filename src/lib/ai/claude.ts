// Claude 호출 공통부 (구현순서 A-1). 앱과 테스트 스크립트가 같이 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다 (Node 스크립트가 직접 불러야 한다). 열쇠와 기록은 매개값(deps)으로 받는다.
//
// 약속
//   * 모든 호출을 ai_calls에 한 줄 남긴다 (용도·지시문 버전·토큰·지연·성공 여부). 실패해도 남긴다.
//   * 시간 제한 30초 (AI_TIMEOUT_MS). 넘으면 실패('timeout')로 돌려준다. 예외를 밖으로 던지지 않는다.
//   * 보내는 내용에는 가명 ID만 넣는다. 실명표(attempt_identities)를 읽는 코드는 이 길에 두지 않는다.
//   * 근거 자료 PDF가 매 호출에 들어가므로 프롬프트 캐시를 처음부터 쓴다 (안 바뀌는 것 → 바뀌는 것 순서).
//   * 안전 거절(stop_reason 'refusal')은 서버 쪽 대체 모델(fallbacks: "default")로 한 번 더 돌린다 (beta).

import type Anthropic from "@anthropic-ai/sdk";
import type {
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";

import type { TablesInsert } from "../supabase/database.types";

/**
 * 시험 AI 밖의 용도(확인 질문, 일치 판정, 하이라이트, 번역, 채점 기준 나누기)의 기본 모델. 아직 정하지 않은 값이다.
 * 시험 AI의 모델은 exam-ai/judge.ts의 EXAM_AI_MODEL이다.
 */
export const DEFAULT_MODEL = "claude-opus-5-5";

/** ai_calls.purpose (DB check와 같은 목록). test·compare만 시험 없이 부를 수 있다. */
export type AiPurpose =
  | "exam_ai"
  | "leak_check"
  | "rubric_split"
  | "followup_question"
  | "followup_verdict"
  | "highlight"
  | "translation"
  | "test"
  | "compare";

/** 장애 분류 (FRD 8절): 시간 초과, 한도 초과, 과부하, 안전 거절, 연결 실패, 그 밖의 API 오류. */
export type AiFailure = "timeout" | "rate_limited" | "overloaded" | "refused" | "connection" | "api_error";

/** 어느 시험·응시의 호출인지. 시험 없는 호출은 test·compare만 된다 (DB가 막는다). */
export type AiCallScope =
  | { purpose: "test" | "compare"; examId: number | null; attemptId?: null }
  | { purpose: Exclude<AiPurpose, "test" | "compare">; examId: number; attemptId: number | null };

export type ClaudeRequest = AiCallScope & {
  promptVersion: string;
  model?: string;
  /** 안 바뀌는 앞부분(지시문·규칙표·근거 자료)부터. 캐시는 이 순서에 기댄다. */
  system: BetaTextBlockParam[];
  messages: BetaMessageParam[];
  maxTokens: number;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
};

export type ClaudeResult =
  | { ok: true; message: BetaMessage; latencyMs: number }
  | { ok: false; failure: AiFailure; latencyMs: number };

export type ClaudeDeps = {
  client: Anthropic;
  /** ai_calls 한 줄 쓰기. 앱은 서버 열쇠 모듈이, 스크립트는 스크립트가 넘긴다. */
  log: (row: TablesInsert<"ai_calls">) => Promise<void>;
  /** 테스트에서 시계를 바꿔 끼우려고 둔다. 기본 Date.now. */
  now?: () => number;
};

/** Claude를 한 번 부른다. 성공·실패와 상관없이 ai_calls에 남긴다. */
export async function callClaude(req: ClaudeRequest, deps: ClaudeDeps): Promise<ClaudeResult> {
  void req;
  void deps;
  throw new Error("not implemented: callClaude (구현순서 A-1)");
}
