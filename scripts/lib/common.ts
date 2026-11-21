// scripts 공통: 원격 DB 연결(서버 열쇠), Claude 클라이언트와 ai_calls 기록, 다시 부르기, 시드 시험 찾기, 근거 자료 받기, 결과 파일 이름의 시각.
// 실행은 pnpm exec tsx --env-file=.env.local scripts/<스크립트>.ts. 열쇠 값은 찍지 않는다.
import { createClient } from "@supabase/supabase-js";

import type { ClaudeDeps, ClaudeRequest, ClaudeResult } from "../../src/lib/ai/claude";
import { createAiCallLogger, createAnthropicClient, type ClaudeCall } from "../../src/lib/ai/client";
import type { BundleRules, MaterialDoc } from "../../src/lib/exam-ai/judge";
import { loadMaterialDocs } from "../../src/lib/materials/repo";
import type { Database } from "../../src/lib/supabase/database.types";
import type { Bundle, ExamStatus } from "../../src/lib/db-enums";

/** seed.sql이 만든 개발용 시드 시험의 제목. 시험 번호를 주지 않은 스크립트는 이 시험을 쓴다. */
export const SEED_TITLE = "[개발] 시범 시험 (대체 문항: 페이브릿지)";

const ENV_HINT = " (--env-file=.env.local)";

export type Db = ReturnType<typeof createClient<Database>>;

/**
 * 서버 열쇠 클라이언트 (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY). 앱의 supabase/admin.ts와 같은 설정이다.
 * admin.ts는 server-only라 스크립트가 부를 수 없고, 서버 열쇠를 만드는 순수 파일을 따로 두면 eslint의 admin 제한(서버 규칙 5)을 비켜 가므로 여기에 둔다.
 */
export function connect(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error(`NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY is not set${ENV_HINT}`);
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

/**
 * callClaude의 deps: 앱과 같은 설정의 Claude 클라이언트(src/lib/ai/client.ts)와 ai_calls 기록 한 줄.
 * 긴 호출은 요청에 timeoutMs를 준다. 호출 함수 하나로 쓰려면 bindClaudeCall(connectClaude(db)).
 */
export function connectClaude(db: Db): ClaudeDeps {
  return { client: createAnthropicClient(ENV_HINT), log: createAiCallLogger(db) };
}

/** call을 부르고 결과를 onResult에 보인 뒤 그대로 돌려준다 (지연·토큰을 모으는 스크립트용). */
export function observeCall(call: ClaudeCall, onResult: (r: ClaudeResult, req: ClaudeRequest) => void): ClaudeCall {
  return async (req) => {
    const r = await call(req);
    onResult(r, req);
    return r;
  };
}

/** 장애는 판정이 아니므로 다시 부른다. 처음 한 번을 넣은 최대 횟수. */
export const MAX_TRIES = 3;

export type Tried<T> = { result: T; tries: number; latencyMs: number };

/**
 * isDone이 참이 될 때까지 MAX_TRIES번까지 부른다. 마지막 결과, 부른 횟수, 지연 합을 돌려준다.
 * latencyOf를 주면 결과마다 그 값을 더하고, 없으면 이 컴퓨터에서 잰 시간을 더한다.
 */
export async function callWithTries<T>(attempt: () => Promise<T>, isDone: (r: T) => boolean, latencyOf?: (r: T) => number): Promise<Tried<T>> {
  let tries = 0;
  let latencyMs = 0;
  for (;;) {
    tries++;
    const started = Date.now();
    const result = await attempt();
    latencyMs += latencyOf ? latencyOf(result) : Date.now() - started;
    if (isDone(result) || tries >= MAX_TRIES) return { result, tries, latencyMs };
  }
}

/** 끝까지 받은 글로 보는 stop_reason. 길이 제한(max_tokens)에 끊긴 글도 답으로 받는다. */
const FINISHED_STOP_REASONS = ["end_turn", "max_tokens"];

export const isFinished = (r: ClaudeResult): boolean => r.ok && FINISHED_STOP_REASONS.includes(r.message.stop_reason ?? "");

/** 끝까지 받은 응답의 글 (블록을 줄로 이어 앞뒤 공백을 뺀다). 끝나지 않았으면 null. */
export const finishedText = (r: ClaudeResult): string | null =>
  r.ok && isFinished(r) ? r.message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim() : null;

export type CallUsage = { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number; model: string | null };

/** 결과 파일에 남기는 토큰 수와 실제로 쓴 모델. 실패했으면 0과 null. */
export function usageOf(r: ClaudeResult | null): CallUsage {
  const usage = r?.ok ? r.message.usage : null;
  return {
    inputTokens: usage?.input_tokens ?? 0,
    cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    model: r?.ok ? r.message.model : null,
  };
}

export type ExamRow = {
  id: number;
  title: string;
  status: ExamStatus;
  rules: Partial<Record<Bundle, BundleRules>>;
};

/** 시험 한 줄과 그 규칙표. 시험 번호가 null이면 시드 시험(제목으로 찾는다). 정확히 하나가 아니면 멈춘다. */
export async function loadExamRow(db: Db, examId: number | null): Promise<ExamRow> {
  const base = db.from("exams").select("id, title, status, rulebooks (rules)");
  const { data: exams, error } = examId === null ? await base.eq("title", SEED_TITLE) : await base.eq("id", examId);
  if (error) throw new Error(`exams lookup failed: ${error.message}`);
  if (!exams || exams.length !== 1) throw new Error(`expected 1 ${examId === null ? "seed exam" : "exam"}, found ${exams?.length ?? 0}`);
  const exam = exams[0];
  return { id: exam.id, title: exam.title, status: exam.status, rules: (exam.rulebooks as unknown as { rules: Partial<Record<Bundle, BundleRules>> }).rules };
}

/** 근거 자료의 쪽 글자 (앱의 lib/materials/repo와 같은 함수). 자료 전체라 필요한 스크립트만 부른다. 하나도 없으면 멈춘다. */
export async function loadMaterials(db: Db, examId: number): Promise<MaterialDoc[]> {
  const docs = await loadMaterialDocs(db, examId);
  if (docs.length === 0) throw new Error(`exam ${examId} has no materials (seed exam: scripts/dev_upload_material.ts)`);
  return docs;
}

/** 결과 파일 이름에 넣는 이 컴퓨터의 시각 (2026-11-20_1405). */
export const stampOf = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

/** md 표 한 칸에 넣을 수 있게. */
export const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
