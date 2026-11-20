// AI 비용·지연 보기 (plan 11.27~29, PRD 8절 "AI 비용·지연": 호출 수, 토큰, 비용, 응답 시간(느린 쪽 5%)).
// 실행: pnpm exec tsx --env-file=.env.local scripts/ai_cost_report.ts [--exam <시험 번호>] [--since 2026-12-02] [--until 2026-12-04] [--out <폴더>]
//
//   * ai_calls는 서버만 읽는 표라(데이터구조) 교수 화면이 아니라 팀이 돌리는 스크립트로 둔다. 서버 열쇠를 쓴다. 값은 찍지 않는다.
//   * 용도(purpose)·모델별로 묶는다. 모델은 실제로 답한 모델이다 (서버 쪽 대체 모델이 답했으면 그 모델, claude.ts servedModel).
//   * 비용은 추정이다: 토큰 × 아래 단가. 캐시 쓰기는 5분 단가 (claude.ts가 cache_control ephemeral 기본값을 쓴다).
//     대체 모델이 답한 호출은 그 모델 단가로 청구되고, 앞서 거절된 시도가 따로 청구될 수 있는데 그 몫은 ai_calls에 없어 빠진다.
//   * 결과는 실행마다 새 md 파일로 쌓는다 (기본: 저장소 밖 03_검증/AI비용_지연).

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { createClient } from "@supabase/supabase-js";

import type { Database } from "../src/lib/supabase/database.types";

/**
 * USD / 백만 토큰. 출처: https://platform.claude.com/docs/en/about-claude/pricing ("as of September 2026", 11.20에 읽음).
 * 바뀌면 여기를 고친다. 이 네 모델은 1M 문맥까지 같은 단가다 (Haiku 5.5는 10만 토큰 넘으면 다른 단가라 따로 적었다).
 */
const PRICES: Record<string, { input: number; cacheWrite5m: number; cacheRead: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, cacheWrite5m: 2.5, cacheRead: 0.1, output: 10 },
  "claude-opus-5-5": { input: 4, cacheWrite5m: 5, cacheRead: 0.2, output: 20 },
  "claude-fable-5-2": { input: 8, cacheWrite5m: 10, cacheRead: 0.2, output: 40 },
  "claude-haiku-5-5": { input: 0.1, cacheWrite5m: 0.125, cacheRead: 0.01, output: 0.5 }, // 프롬프트 10만 토큰 이하 단가
};

type Row = Pick<
  Database["public"]["Tables"]["ai_calls"]["Row"],
  "purpose" | "model" | "ok" | "latency_ms" | "input_tokens" | "cache_read_tokens" | "cache_write_tokens" | "output_tokens" | "exam_id" | "created_at"
>;

const PAGE = 1000;

async function main() {
  const { values } = parseArgs({ options: { exam: { type: "string" }, since: { type: "string" }, until: { type: "string" }, out: { type: "string" } } });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY is not set (--env-file=.env.local)");
  const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db
      .from("ai_calls")
      .select("purpose, model, ok, latency_ms, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, exam_id, created_at")
      .order("id")
      .range(from, from + PAGE - 1);
    if (values.exam) q = q.eq("exam_id", Number(values.exam));
    if (values.since) q = q.gte("created_at", values.since);
    if (values.until) q = q.lt("created_at", values.until);
    const { data, error } = await q;
    if (error) throw new Error(`ai_calls read failed: ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE) break;
  }

  const md = report(rows, values);
  console.log(md);
  const outDir = resolve(values.out ?? join(process.cwd(), "../../03_검증/AI비용_지연"));
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const file = join(outDir, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${values.exam ? `_exam${values.exam}` : ""}.md`);
  writeFileSync(file, md);
  console.log(`saved ${file}`);
}

/** 느린 쪽 값 (nearest-rank). */
function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

function priceOf(model: string) {
  return PRICES[model] ?? Object.entries(PRICES).find(([k]) => model.startsWith(k))?.[1] ?? null;
}

export function costOf(r: Pick<Row, "model" | "input_tokens" | "cache_read_tokens" | "cache_write_tokens" | "output_tokens">): number | null {
  const pr = priceOf(r.model);
  if (!pr) return null;
  return (r.input_tokens * pr.input + r.cache_write_tokens * pr.cacheWrite5m + r.cache_read_tokens * pr.cacheRead + r.output_tokens * pr.output) / 1_000_000;
}

function report(rows: Row[], filter: { exam?: string; since?: string; until?: string }): string {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.purpose}\t${r.model}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const usd = (n: number | null) => (n === null ? "단가 없음" : `$${n.toFixed(4)}`);
  const sum = (rs: Row[], f: (r: Row) => number) => rs.reduce((a, r) => a + f(r), 0);
  const costSum = (rs: Row[]) => {
    const cs = rs.map(costOf);
    return cs.some((c) => c === null) ? null : cs.reduce((a: number, c) => a + (c ?? 0), 0);
  };

  const lines = [
    "# AI 비용·지연",
    "",
    `- 범위: ${filter.exam ? `시험 ${filter.exam}` : "전체"}${filter.since ? ` · ${filter.since}부터` : ""}${filter.until ? ` · ${filter.until} 전까지` : ""} · 호출 ${rows.length}번`,
    "- 비용은 토큰 × 공식 단가로 낸 추정이다 (scripts/ai_cost_report.ts의 PRICES). 지연은 우리 서버에서 잰 응답 시간이다.",
    "",
    "| 용도 | 모델 | 호출 | 실패 | 입력 | 캐시 읽기 | 캐시 쓰기 | 출력 | 추정 비용 | 호출당 | 지연 중앙 | 느린 5% | 가장 느림 |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const [k, rs] of [...groups].sort()) {
    const [purpose, model] = k.split("\t");
    const lat = rs.map((r) => r.latency_ms).sort((a, b) => a - b);
    const cost = costSum(rs);
    lines.push(
      `| ${purpose} | ${model} | ${rs.length} | ${rs.filter((r) => !r.ok).length} | ${sum(rs, (r) => r.input_tokens)} | ${sum(rs, (r) => r.cache_read_tokens)} | ${sum(rs, (r) => r.cache_write_tokens)} | ${sum(rs, (r) => r.output_tokens)} | ${usd(cost)} | ${usd(cost === null ? null : cost / rs.length)} | ${percentile(lat, 0.5)}ms | ${percentile(lat, 0.95)}ms | ${lat.at(-1) ?? 0}ms |`,
    );
  }
  const total = costSum(rows);
  lines.push("", `**합계 추정 비용: ${usd(total)}** (호출 ${rows.length}번, 실패 ${rows.filter((r) => !r.ok).length}번)`, "");
  return lines.join("\n");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
