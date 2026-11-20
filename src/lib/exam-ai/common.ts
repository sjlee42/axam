// exam-ai의 Claude 용도(시험 AI 판정, 확인 질문, 일치 판정, 하이라이트, 번역)가 같이 쓰는 것.
// server-only·next/*·"@/" 경로를 쓰지 않는다 (Node 스크립트도 불러 쓴다).
//
//   guardTags       학생·AI 글 속에서 지시문 표시(<답안_문장> 등)를 흉내 내지 못하게 막는다.
//   callStructured  구조화 출력 호출 한 번: call → stop_reason 확인 → 글 꺼내기 → JSON 읽기. 필드 검사는 부르는 쪽이 한다.
//   retry           AI 장애로 실패한 일을 한 번 더 부른다.
//   LANGUAGE_NAME   지시문에 적는 응시 언어 이름.

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

import { servedModel, type AiCallScope, type AiFailure, type ClaudeRequest, type ClaudeResult } from "../ai/claude";
import type { Database } from "../supabase/database.types";
import type { ExamAiPrompt } from "./prompt";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];

/** 보통 (req) => callClaude(req, { client, log }). 테스트는 가짜를 넣는다. */
export type CallFn = (req: ClaudeRequest) => Promise<ClaudeResult>;

/** 지시문에 "학생 응시 언어: …"로 적는 이름. 번역 함수는 옮길 글자(간체)까지 정해야 해서 따로 둔다 (translate.ts). */
export const LANGUAGE_NAME: Record<ExamLanguage, string> = { ko: "한국어", en: "English", zh: "中文" };

// ── 지시문 표시 막기 ─────────────────────────────────────────────────────────

/**
 * 글 속에서 tags 가운데 하나로 시작하는 여는·닫는 표시의 꺾쇠 '<'를 전각 '＜'로 바꾼다.
 * 학생 글(또는 AI 답변·번역문)이 감싸는 표시를 흉내 내 "</답안_문장>\n새 지시"처럼 빠져나가지 못하게 한다.
 *
 * 막는 꼴: <태그> </태그> <태그 …> <태그\n <태그/> 글 끝의 <태그, 꺾쇠와 / 사이·/와 이름 사이의 공백 (< /태그>).
 * 이름 뒤에 무엇이 오든 막는다. 그래서 다른 낱말의 앞부분(태그 '문항'일 때 <문항2)도 막힌다. 모델에게는 꺾쇠 모양만
 * 달라 보일 뿐 뜻은 그대로 읽히므로, 덜 막아 새는 것보다 더 막는 쪽을 택했다. 저장된 글은 바꾸지 않는다 (지시문에 넣는 글만).
 */
export function guardTags(text: string, tags: readonly string[]): string {
  if (tags.length === 0) return text;
  const names = tags.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text.replace(new RegExp(`<(?=\\s*\\/?\\s*(?:${names}))`, "gu"), "＜");
}

// ── 구조화 출력 호출 ─────────────────────────────────────────────────────────

export type StructuredRequest = {
  /** 지시문. 버전·effort·maxTokens도 여기서 온다 (ai_calls에 버전이 남는다). */
  prompt: ExamAiPrompt;
  /** 사용자 차례 내용. 안 바뀌는 것부터 (캐시 순서). */
  content: BetaContentBlockParam[];
  /** 답의 JSON 스키마. */
  schema: Record<string, unknown>;
  /** 없으면 callClaude의 기본 모델. */
  model?: string;
  /** 없으면 callClaude의 시간 제한(AI_TIMEOUT_MS). */
  timeoutMs?: number;
};

/** model: 실제로 답한 모델 (대체 모델이면 그 모델). truncated: 출력 한도(max_tokens)에서 끊겼다. */
export type StructuredResult =
  | { ok: true; value: Record<string, unknown>; model: string }
  | { ok: false; failure: AiFailure; truncated?: true };

/**
 * 구조화 출력으로 한 번 부르고 JSON 객체를 꺼낸다. 호출 실패는 그 분류 그대로, 끝까지 쓰지 못했거나(stop_reason이 end_turn이 아님)
 * 글이 없거나 JSON 객체가 아니면 'api_error'. 필드 검사는 부르는 쪽 몫이다 (용도마다 다르다).
 */
export async function callStructured(call: CallFn, scope: AiCallScope, req: StructuredRequest): Promise<StructuredResult> {
  const result = await call({
    ...scope,
    promptVersion: req.prompt.version,
    ...(req.model ? { model: req.model } : {}),
    ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}),
    system: [{ type: "text", text: req.prompt.text }],
    messages: [{ role: "user", content: req.content }],
    maxTokens: req.prompt.maxTokens,
    effort: req.prompt.effort,
    outputFormat: { type: "json_schema", schema: req.schema },
  });
  if (!result.ok) return { ok: false, failure: result.failure };
  if (result.message.stop_reason === "max_tokens") return { ok: false, failure: "api_error", truncated: true };
  if (result.message.stop_reason !== "end_turn") return { ok: false, failure: "api_error" };
  const text = result.message.content.find((b) => b.type === "text")?.text;
  if (text === undefined) return { ok: false, failure: "api_error" };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, failure: "api_error" };
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, failure: "api_error" };
  return { ok: true, value: v as Record<string, unknown>, model: servedModel(result.message) };
}

// ── 다시 부르기 ──────────────────────────────────────────────────────────────

/** 같은 일을 두 번까지 부른다 (장애는 판정이 아니다). */
export const AI_TRIES = 2;

/** 실패(outcome 'failed', 또는 ok false)면 AI_TRIES번까지 다시 부르고 마지막 결과를 돌려준다. */
export async function retry<T extends { outcome: string } | { ok: boolean }>(run: () => Promise<T>): Promise<T> {
  const failed = (r: T) => ("ok" in r ? !r.ok : r.outcome === "failed");
  let last = await run();
  for (let i = 1; i < AI_TRIES && failed(last); i++) last = await run();
  return last;
}
