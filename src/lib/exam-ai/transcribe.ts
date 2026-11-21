// 강의자료 옮기기 (약속_강의자료글자 2절): 잘라 낸 PDF 한 묶음(1~4쪽)을 Claude 한 번 불러 쪽마다 마크다운으로.
// 지시문은 transcribe-prompt.ts. 묶음 자르기, 원본 쪽 번호 붙이기, 다시 부르기(1쪽씩), 저장은 백엔드 몫이다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 약속
//   * 쪽 번호는 묶음 안 순서(index 1..pageCount)로 돌려준다. 모델이 원본 쪽 번호를 지어낼 틈을 주지 않는다.
//   * 1..pageCount가 한 번씩 오지 않거나 body가 글이 아니면 통째로 실패('shape'). 반만 맞는 결과를 저장하지 않는다.
//   * 빈 쪽은 body "" (실패가 아니다).

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

import { MODELS } from "../ai/claude";
import { callStructured, type CallFn } from "./common";
import { TRANSCRIBE_PROMPT } from "./transcribe-prompt";

/** 옮기기 모델 (사용자 결정, 11.21: 정확도 우선 Opus 5.5, effort low). 바꾸면 converted_by가 달라진다. */
export const TRANSCRIBE_MODEL = MODELS.opus;

/** 한 묶음의 쪽 수 상한. */
export const TRANSCRIBE_BATCH_PAGES = 4;

export type TranscribeInput = {
  /** 잘라 낸 PDF (1~4쪽). */
  pdfBase64: string;
  /** 잘라 낸 PDF의 쪽 수 (1~TRANSCRIBE_BATCH_PAGES). */
  pageCount: number;
  /** 자료 이름 (확장자 뗀 것). 모델이 무슨 자료인지 알게 한다. */
  title: string;
};

/** ai_calls에 남길 시험. 용도는 늘 material_convert. */
export type TranscribeScope = { examId: number };

export type TranscribeDeps = {
  /** 보통 (req) => callClaude(req, { client, log }). */
  call: CallFn;
  /** 묶음 하나의 시간 제한 (AI_TIMEOUT_MS 30초로는 4쪽이 끝나지 않는다). */
  timeoutMs: number;
};

export type TranscribeResult =
  /** convertedBy: "실제로 답한 모델 / 지시문 버전" (materials.converted_by). */
  | { ok: true; pages: { index: number; body: string }[]; convertedBy: string }
  | { ok: false; reason: "refused" | "truncated" | "shape" | "error" };

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    pages: {
      type: "array",
      items: {
        type: "object",
        properties: { page: { type: "integer" }, body: { type: "string" } },
        required: ["page", "body"],
        additionalProperties: false,
      },
    },
  },
  required: ["pages"],
  additionalProperties: false,
} as const;

export async function transcribeBatch(input: TranscribeInput, scope: TranscribeScope, deps: TranscribeDeps): Promise<TranscribeResult> {
  const k = input.pageCount;
  if (!Number.isInteger(k) || k < 1 || k > TRANSCRIBE_BATCH_PAGES || !input.pdfBase64) return { ok: false, reason: "error" };

  const content: BetaContentBlockParam[] = [
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: input.pdfBase64 } },
    { type: "text", text: `자료 이름: ${oneLine(input.title)}\n<쪽_수>${k}</쪽_수>` },
  ];
  const result = await callStructured(
    deps.call,
    { purpose: "material_convert", examId: scope.examId, attemptId: null },
    { prompt: TRANSCRIBE_PROMPT, model: TRANSCRIBE_MODEL, content, schema: OUTPUT_SCHEMA, timeoutMs: deps.timeoutMs },
  );
  if (!result.ok) {
    if (result.failure === "refused") return { ok: false, reason: "refused" };
    return { ok: false, reason: result.truncated ? "truncated" : "error" };
  }

  const pages = readPages(result.value, k);
  if (!pages) return { ok: false, reason: "shape" };
  return { ok: true, pages, convertedBy: `${result.model} / ${TRANSCRIBE_PROMPT.version}` };
}

/** 1..k가 한 번씩, body는 글. index 순서로 돌려준다. 아니면 null. */
function readPages(value: Record<string, unknown>, k: number): { index: number; body: string }[] | null {
  const rows = value.pages;
  if (!Array.isArray(rows) || rows.length !== k) return null;
  const got = new Map<number, string>();
  for (const r of rows as unknown[]) {
    const o = r as Record<string, unknown> | null;
    if (!o || !Number.isInteger(o.page) || typeof o.body !== "string") return null;
    const page = o.page as number;
    if (page < 1 || page > k || got.has(page)) return null;
    got.set(page, o.body.trim());
  }
  return [...got.entries()].sort((a, b) => a[0] - b[0]).map(([index, body]) => ({ index, body }));
}

/** 이름 속 줄바꿈이 지시문처럼 보이지 않게 한 줄로. */
function oneLine(s: string): string {
  return s.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/[<>]/g, "").trim();
}
