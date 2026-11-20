// A-1 Claude 호출 공통부: 모든 호출을 ai_calls에 한 줄, 30초 제한, 장애 분류, 예외를 밖으로 던지지 않음 (FRD 8절)
import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";

import type { TablesInsert } from "../supabase/database.types";
import { AI_TIMEOUT_MS } from "../rules";
import { callClaude, DEFAULT_MODEL, type ClaudeRequest } from "./claude";

type Row = TablesInsert<"ai_calls">;

const MESSAGE = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-5-5",
  content: [{ type: "text", text: "답변" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 1000, cache_creation_input_tokens: 150 },
};

function fakeClient(impl: (params: unknown, options: unknown) => Promise<unknown>) {
  const create = vi.fn(impl);
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

/** now()가 부를 때마다 1000ms → 1250ms … 처럼 시계를 흘려 지연을 잰다. */
function clock(...times: number[]) {
  let i = 0;
  return () => times[Math.min(i++, times.length - 1)];
}

const examReq = (over: Partial<ClaudeRequest> = {}): ClaudeRequest =>
  ({
    purpose: "exam_ai",
    examId: 1,
    attemptId: 3,
    promptVersion: "exam-ai-v0",
    model: "claude-sonnet-5-5",
    system: [{ type: "text", text: "지시문" }],
    messages: [{ role: "user", content: "질문" }],
    maxTokens: 1024,
    effort: "medium",
    ...over,
  }) as ClaudeRequest;

describe("Claude 호출", () => {
  it("성공하면 메시지를 돌려주고, 용도·지시문 버전·토큰·지연·성공을 한 줄 남긴다", async () => {
    const { client } = fakeClient(async () => MESSAGE);
    const rows: Row[] = [];
    const r = await callClaude(examReq(), { client, log: async (row) => void rows.push(row), now: clock(1000, 1250) });
    expect(r).toMatchObject({ ok: true, latencyMs: 250 });
    expect(rows).toEqual([
      {
        purpose: "exam_ai",
        exam_id: 1,
        attempt_id: 3,
        model: "claude-sonnet-5-5",
        prompt_version: "exam-ai-v0",
        input_tokens: 1200,
        output_tokens: 80,
        cache_read_tokens: 1000,
        cache_write_tokens: 150,
        latency_ms: 250,
        ok: true,
        error: null,
      },
    ]);
  });

  it("요청: 모델·최대 토큰·지시문·대화·생각 깊이·프롬프트 캐시·서버 쪽 대체 모델, 호출마다 30초 제한·재시도 없음", async () => {
    const { client, create } = fakeClient(async () => MESSAGE);
    await callClaude(examReq(), { client, log: async () => {} });
    const [params, options] = create.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(params).toMatchObject({
      model: "claude-sonnet-5-5",
      max_tokens: 1024,
      system: [{ type: "text", text: "지시문" }],
      messages: [{ role: "user", content: "질문" }],
      output_config: { effort: "medium" },
      cache_control: { type: "ephemeral" },
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"],
    });
    expect(params).not.toHaveProperty("temperature");
    expect(options).toMatchObject({ timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  });

  it("시간 제한을 주면 그 값으로 부르고, API 매개값에는 넣지 않는다", async () => {
    const { client, create } = fakeClient(async () => MESSAGE);
    await callClaude(examReq({ timeoutMs: 300_000 }), { client, log: async () => {} });
    const [params, options] = create.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(options).toMatchObject({ timeout: 300_000, maxRetries: 0 });
    expect(params).not.toHaveProperty("timeoutMs");
  });

  it("모델을 정하지 않으면 기본 모델, 생각 깊이를 정하지 않으면 보내지 않는다", async () => {
    const { client, create } = fakeClient(async () => MESSAGE);
    await callClaude(examReq({ model: undefined, effort: undefined }), { client, log: async () => {} });
    const [params] = create.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(params.model).toBe(DEFAULT_MODEL);
    expect(params).not.toHaveProperty("output_config");
  });

  it("JSON 스키마를 주면 생각 깊이와 함께 output_config에 넣는다", async () => {
    const { client, create } = fakeClient(async () => MESSAGE);
    const format = { type: "json_schema" as const, schema: { type: "object" } };
    await callClaude(examReq({ outputFormat: format }), { client, log: async () => {} });
    const [params] = create.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(params.output_config).toEqual({ effort: "medium", format });
  });

  it("대체 모델이 답했으면 usage.iterations의 대체 모델을 남긴다", async () => {
    const { client } = fakeClient(async () => ({
      ...MESSAGE,
      usage: { ...MESSAGE.usage, iterations: [{ type: "fallback_message", model: "claude-opus-5-5" }] },
    }));
    const rows: Row[] = [];
    await callClaude(examReq(), { client, log: async (row) => void rows.push(row) });
    expect(rows[0].model).toBe("claude-opus-5-5");
  });

  it("대체 모델이 답했으면 기록에는 실제로 답한 모델을 남긴다", async () => {
    const { client } = fakeClient(async () => ({ ...MESSAGE, model: "claude-opus-5-5" }));
    const rows: Row[] = [];
    await callClaude(examReq(), { client, log: async (row) => void rows.push(row) });
    expect(rows[0].model).toBe("claude-opus-5-5");
  });

  it("AI_TEST_MODEL이 있으면 그 모델로 부르고 기록한다. 배포본(VERCEL)에서는 무시한다", async () => {
    vi.stubEnv("AI_TEST_MODEL", "claude-haiku-5-5");
    try {
      const local = fakeClient(async () => ({ ...MESSAGE, model: "claude-haiku-5-5" }));
      const rows: Row[] = [];
      await callClaude(examReq(), { client: local.client, log: async (row) => void rows.push(row) });
      expect((local.create.mock.calls[0][0] as { model: string }).model).toBe("claude-haiku-5-5");
      expect(rows[0].model).toBe("claude-haiku-5-5");

      vi.stubEnv("VERCEL", "1");
      const deployed = fakeClient(async () => MESSAGE);
      await callClaude(examReq(), { client: deployed.client, log: async () => {} });
      expect((deployed.create.mock.calls[0][0] as { model: string }).model).toBe("claude-sonnet-5-5");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("시험 없는 테스트 호출은 exam_id·attempt_id를 비워 남긴다", async () => {
    const { client } = fakeClient(async () => MESSAGE);
    const rows: Row[] = [];
    await callClaude(examReq({ purpose: "test", examId: null, attemptId: null } as Partial<ClaudeRequest>), {
      client,
      log: async (row) => void rows.push(row),
    });
    expect(rows[0]).toMatchObject({ purpose: "test", exam_id: null, attempt_id: null });
  });

  it("안전 거절(stop_reason refusal)은 실패 'refused'로 돌려주고, 토큰과 함께 실패로 남긴다", async () => {
    const { client } = fakeClient(async () => ({ ...MESSAGE, stop_reason: "refusal", content: [] }));
    const rows: Row[] = [];
    const r = await callClaude(examReq(), { client, log: async (row) => void rows.push(row) });
    expect(r).toMatchObject({ ok: false, failure: "refused" });
    expect(rows[0]).toMatchObject({ ok: false, input_tokens: 1200, error: "refusal" });
  });

  const overloaded = () =>
    APIError.generate(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "Overloaded", new Headers());

  const credit = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";

  it.each([
    ["timeout", () => new APIConnectionTimeoutError(), "timeout"],
    ["connection", () => new APIConnectionError({ message: "socket hang up" }), "connection: socket hang up"],
    ["rate_limited", () => APIError.generate(429, { type: "error", error: { type: "rate_limit_error", message: "slow" } }, "slow", new Headers()), "429 rate_limit_error: slow"],
    ["overloaded", overloaded, "529 overloaded_error: Overloaded"],
    ["api_error", () => APIError.generate(500, { type: "error", error: { type: "api_error", message: "boom" } }, "boom", new Headers()), "500 api_error: boom"],
    ["api_error", () => APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: credit } }, credit, new Headers()), `400 invalid_request_error: ${credit}`],
    ["api_error", () => new TypeError("unexpected"), "TypeError: unexpected"],
  ] as const)("오류는 예외 대신 실패 '%s'로 돌려주고, 토큰 0과 원인으로 실패를 남긴다", async (failure, makeError, error) => {
    const { client } = fakeClient(async () => {
      throw makeError();
    });
    const rows: Row[] = [];
    const r = await callClaude(examReq(), { client, log: async (row) => void rows.push(row), now: clock(0, 30_000) });
    expect(r).toEqual({ ok: false, failure, latencyMs: 30_000, error });
    expect(rows).toEqual([
      expect.objectContaining({ ok: false, input_tokens: 0, output_tokens: 0, latency_ms: 30_000, model: "claude-sonnet-5-5", error }),
    ]);
  });

  it("긴 에러 메시지는 200자 안으로 잘라 남긴다", async () => {
    const long = "x".repeat(500);
    const { client } = fakeClient(async () => {
      throw APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: long } }, long, new Headers());
    });
    const rows: Row[] = [];
    await callClaude(examReq(), { client, log: async (row) => void rows.push(row) });
    expect(rows[0].error).toHaveLength(200);
    expect(rows[0].error?.startsWith("400 invalid_request_error: xxx")).toBe(true);
  });

  it("기록이 실패해도(DB 장애) 학생에게 갈 결과는 그대로 돌려준다", async () => {
    const { client } = fakeClient(async () => MESSAGE);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await callClaude(examReq(), {
      client,
      log: async () => {
        throw new Error("db down");
      },
    });
    expect(r.ok).toBe(true);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
