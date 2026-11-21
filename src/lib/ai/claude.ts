// Claude 호출 공통부 (구현순서 A-1). 앱과 테스트 스크립트가 같이 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다 (Node 스크립트가 직접 불러야 한다). 열쇠와 기록은 매개값(deps)으로 받는다.
//
// 약속
//   * 모든 호출을 ai_calls에 한 줄 남긴다 (용도·지시문 버전·토큰·지연·성공 여부). 실패해도 남긴다.
//     실패하면 원인(HTTP status·에러 type·메시지)을 error에 200자 안으로 남긴다. 보낸 내용은 넣지 않는다.
//   * 시간 제한 30초 (AI_TIMEOUT_MS). 넘으면 실패('timeout')로 돌려준다. 예외를 밖으로 던지지 않는다.
//     시험 중이 아닌 준비 작업(개념어 대응표, 누수 점검 요청 만들기)만 timeoutMs로 늘린다.
//   * 보내는 내용에는 가명 ID만 넣는다. 실명표(attempt_identities)를 읽는 코드는 이 길에 두지 않는다.
//   * 근거 자료(쪽 글자)가 매 호출에 들어가므로 프롬프트 캐시를 처음부터 쓴다 (안 바뀌는 것 → 바뀌는 것 순서).
//   * 로컬 동작 확인은 싼 모델로: 환경 변수 AI_TEST_MODEL이 있으면 req.model 대신 그 모델을 쓴다 (.env.local에 claude-haiku-5-5).
//     Vercel(배포본)에서는 읽지 않는다. ai_calls.model에는 실제로 쓴 모델이 남는다.
//     예외: 누수 점검 기록·지시문 평가처럼 모델 자체가 결과인 측정은 AI_TEST_MODEL을 빼고 돌린다 (AI_TEST_MODEL= pnpm exec tsx ...).
//   * 안전 거절(stop_reason 'refusal')은 서버 쪽 대체 모델(fallbacks: "default")로 한 번 더 돌린다 (beta).

import { APIConnectionError, APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import type {
  BetaJSONOutputFormat,
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";

import { AI_TIMEOUT_MS } from "../rules";
import type { TablesInsert } from "../supabase/database.types";

/** 쓰는 Claude 모델 id. 용도별 모델 상수(DEFAULT_MODEL, EXAM_AI_MODEL, TRANSCRIBE_MODEL …)는 여기서 고른다. */
export const MODELS = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
} as const;

/**
 * 시험 AI 밖의 용도(확인 질문, 일치 판정, 하이라이트, 번역, 채점 기준 나누기)의 기본 모델. 아직 정하지 않은 값이다.
 * 시험 AI의 모델은 exam-ai/judge.ts의 EXAM_AI_MODEL이다.
 */
export const DEFAULT_MODEL = MODELS.opus;

/** ai_calls.purpose (DB check와 같은 목록). test·compare만 시험 없이 부를 수 있다. */
export type AiPurpose =
  | "exam_ai"
  | "leak_check"
  | "rubric_split"
  | "followup_question"
  | "followup_verdict"
  | "highlight"
  | "translation"
  | "material_convert"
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
  /** 답을 JSON 스키마에 맞춰 받는다 (구조화 출력). */
  outputFormat?: BetaJSONOutputFormat;
  /** 시간 제한. 없으면 AI_TIMEOUT_MS. 학생·교수가 기다리는 호출은 늘리지 않는다. */
  timeoutMs?: number;
};

export type ClaudeResult =
  | { ok: true; message: BetaMessage; latencyMs: number }
  | { ok: false; failure: AiFailure; latencyMs: number; /** ai_calls.error와 같은 값 (점검 스크립트가 찍는다). */ error?: string };

export type ClaudeDeps = {
  client: Anthropic;
  /** ai_calls 한 줄 쓰기. 앱은 서버 열쇠 모듈이, 스크립트는 스크립트가 넘긴다. */
  log: (row: TablesInsert<"ai_calls">) => Promise<void>;
  /** 테스트에서 시계를 바꿔 끼우려고 둔다. 기본 Date.now. */
  now?: () => number;
};

/** 서버 쪽 대체 모델(fallbacks)을 켜는 beta 머리말. */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Claude를 한 번 부른다. 성공·실패와 상관없이 ai_calls에 남긴다. 예외를 던지지 않는다. */
export async function callClaude(req: ClaudeRequest, deps: ClaudeDeps): Promise<ClaudeResult> {
  const now = deps.now ?? Date.now;
  const model = testModel() ?? req.model ?? DEFAULT_MODEL;
  const started = now();

  let message: BetaMessage | null = null;
  let failure: AiFailure | null = null;
  let error: string | null = null;
  try {
    message = await deps.client.beta.messages.create(
      {
        model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: req.messages,
        ...(req.effort || req.outputFormat
          ? {
              output_config: {
                ...(req.effort ? { effort: req.effort } : {}),
                ...(req.outputFormat ? { format: req.outputFormat } : {}),
              },
            }
          : {}),
        // 마지막 캐시 가능 블록에 표시가 붙는다: 지시문·근거 자료(앞) + 앞선 대화까지 다음 호출이 다시 읽는다.
        cache_control: { type: "ephemeral" },
        fallbacks: "default",
        betas: [FALLBACK_BETA],
      },
      { timeout: req.timeoutMs ?? AI_TIMEOUT_MS, maxRetries: 0 },
    );
    if (message.stop_reason === "refusal") {
      failure = "refused";
      error = "refusal";
    }
  } catch (e) {
    failure = classifyError(e);
    error = describeError(e);
  }
  const latencyMs = now() - started;

  const usage = message?.usage;
  await safeLog(deps, {
    purpose: req.purpose,
    exam_id: req.examId,
    attempt_id: req.attemptId ?? null,
    model: message ? servedModel(message) : model,
    prompt_version: req.promptVersion,
    input_tokens: usage?.input_tokens ?? 0,
    output_tokens: usage?.output_tokens ?? 0,
    cache_read_tokens: usage?.cache_read_input_tokens ?? 0,
    cache_write_tokens: usage?.cache_creation_input_tokens ?? 0,
    latency_ms: latencyMs,
    ok: failure === null,
    error,
  });

  if (failure !== null || message === null) return { ok: false, failure: failure ?? "api_error", latencyMs, error: error ?? undefined };
  return { ok: true, message, latencyMs };
}

/** 로컬 동작 확인용 모델 (AI_TEST_MODEL). 배포본(VERCEL)에서는 없는 것으로 본다. 결과를 남기는 scripts가 섞이지 않게 확인할 때도 쓴다. */
export function testModel(): string | undefined {
  if (process.env.VERCEL) return undefined;
  return process.env.AI_TEST_MODEL || undefined;
}

/** 실제로 답한 모델. 대체 모델이 답했으면 usage.iterations의 'fallback_message'에 그 모델이 적힌다. */
export function servedModel(message: BetaMessage): string {
  const iterations = message.usage?.iterations ?? [];
  for (let i = iterations.length - 1; i >= 0; i--) {
    const it = iterations[i] as { type?: string; model?: string };
    if (it.type === "fallback_message" && it.model) return it.model;
  }
  return message.model;
}

function classifyError(e: unknown): AiFailure {
  // 시간 초과는 연결 실패의 하위 종류라 먼저 본다.
  if (e instanceof APIConnectionTimeoutError) return "timeout";
  if (e instanceof APIConnectionError) return "connection";
  if (e instanceof APIError) {
    if (e.status === 429) return "rate_limited";
    if (e.status === 529) return "overloaded";
  }
  return "api_error";
}

/** ai_calls.error에 넣을 실패 원인. 예: "400 invalid_request_error: Your credit balance is too low ...", "timeout". */
const ERROR_MAX = 200;
function describeError(e: unknown): string {
  let s: string;
  if (e instanceof APIConnectionTimeoutError) s = "timeout";
  else if (e instanceof APIConnectionError) s = `connection: ${e.message}`;
  else if (e instanceof APIError) s = `${e.status ?? "-"} ${e.type ?? "unknown"}: ${e.apiMessage ?? e.message}`;
  else s = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return s.length > ERROR_MAX ? s.slice(0, ERROR_MAX - 1) + "…" : s;
}

/** 기록이 실패해도(DB 장애) 결과는 그대로 돌려준다. 빠진 기록은 서버 로그로 남긴다. */
async function safeLog(deps: ClaudeDeps, row: TablesInsert<"ai_calls">) {
  try {
    await deps.log(row);
  } catch (e) {
    console.error("ai_calls 기록 실패", { purpose: row.purpose, exam_id: row.exam_id, ok: row.ok }, e);
  }
}
