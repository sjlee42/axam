// 시험 뒤 일괄 처리 (FRD 9절, 구현순서 C-5 4·6): 완료된 응시마다 확인 답 일치 판정과 답안지 하이라이트를 만든다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/after_exam.ts --exam <시험 번호> [--attempt <응시 번호>] [--concurrency 3]
//
//   * 응시 하나의 일은 src/lib/after-exam-core.ts (processAttemptCore). 이 스크립트는 응시를 고르고 동시에 몇 개 돌릴지만 정한다.
//   * 완료(completed)된 응시만 한다. 이미 판정이 있는 질문, 이미 하이라이트를 만든 칸은 건너뛴다 → 여러 번 돌려도 된다.
//     실패한 질문·칸은 아무것도 적지 않으므로 다시 돌리면 그것만 다시 한다 (FRD 8절 "시험 뒤 작업이므로 다시 돌린다").
//   * 답안지를 연 응시(채점 기록·점수)에는 하이라이트를 쓰지 않는다 (DB가 막는다). 채점 전에 돌린다.
//   * 호출은 ai_calls에 purpose followup_verdict·highlight로 남는다. 서버 열쇠를 쓴다. 값은 찍지 않는다.

import { parseArgs } from "node:util";

import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

import { processAttemptCore, type AfterExamResult } from "../src/lib/after-exam-core";
import { createAfterExamRepo } from "../src/lib/after-exam-repo";
import { callClaude, type ClaudeRequest } from "../src/lib/ai/claude";
import { classifySentences } from "../src/lib/exam-ai/highlight";
import { CURRENT_HIGHLIGHT_PROMPT } from "../src/lib/exam-ai/highlight-prompt";
import { judgeFollowupAnswer } from "../src/lib/exam-ai/verdict";
import { CURRENT_VERDICT_PROMPT } from "../src/lib/exam-ai/verdict-prompt";
import { AI_TIMEOUT_MS } from "../src/lib/rules";
import type { Database } from "../src/lib/supabase/database.types";

async function main() {
  const { values } = parseArgs({ options: { exam: { type: "string" }, attempt: { type: "string" }, concurrency: { type: "string", default: "3" } } });
  const examId = Number(values.exam);
  if (!Number.isSafeInteger(examId) || examId <= 0) throw new Error("--exam <시험 번호> is required");
  const concurrency = Math.max(1, Number(values.concurrency) || 1);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!url || !key || !apiKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY / ANTHROPIC_API_KEY is not set (--env-file=.env.local)");
  const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  const log = async (row: Database["public"]["Tables"]["ai_calls"]["Insert"]) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  };
  const call = (req: ClaudeRequest) => callClaude(req, { client, log });

  let q = db.from("attempts").select("id, pseudonym").eq("exam_id", examId).eq("status", "completed").order("id");
  if (values.attempt) q = q.eq("id", Number(values.attempt));
  const { data: attempts, error } = await q;
  if (error) throw new Error(`attempts lookup failed: ${error.message}`);
  console.log(`exam ${examId}: completed attempts ${attempts.length}`);

  const repo = createAfterExamRepo(db);
  const deps = {
    prompts: { verdict: CURRENT_VERDICT_PROMPT, highlight: CURRENT_HIGHLIGHT_PROMPT },
    judge: (input: Parameters<typeof judgeFollowupAnswer>[0], scope: Parameters<typeof judgeFollowupAnswer>[1]) => judgeFollowupAnswer(input, scope, { call }),
    classify: (input: Parameters<typeof classifySentences>[0], scope: Parameters<typeof classifySentences>[1]) => classifySentences(input, scope, { call }),
  };

  const started = Date.now();
  const results: { id: number; pseudonym: string; result: AfterExamResult | { error: string } }[] = [];
  let next = 0;
  const worker = async () => {
    while (next < attempts.length) {
      const a = attempts[next++];
      try {
        results.push({ id: a.id, pseudonym: a.pseudonym, result: await processAttemptCore(a.id, repo, deps) });
      } catch (e) {
        results.push({ id: a.id, pseudonym: a.pseudonym, result: { error: e instanceof Error ? e.message : String(e) } });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, attempts.length) }, worker));

  results.sort((x, y) => x.id - y.id);
  let failed = 0;
  for (const r of results) {
    const res = r.result;
    if ("error" in res) {
      failed++;
      console.log(`  attempt ${r.id} (${r.pseudonym}): ERROR ${res.error}`);
    } else if (!res.ok) {
      console.log(`  attempt ${r.id} (${r.pseudonym}): ${res.reason}`);
    } else {
      const t = (x: { done: number; skipped: number; failed: number }) => `done ${x.done} · skipped ${x.skipped} · failed ${x.failed}`;
      if (res.verdicts.failed || res.highlights.failed) failed++;
      console.log(`  attempt ${r.id} (${r.pseudonym}): verdicts ${t(res.verdicts)} | highlights ${t(res.highlights)}`);
    }
  }
  console.log(`finished in ${((Date.now() - started) / 1000).toFixed(1)}s, attempts with failures: ${failed}`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
