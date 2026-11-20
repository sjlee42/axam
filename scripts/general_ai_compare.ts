// 3단 비교의 범용 AI 단 (03_검증/시험AI_샜다_기준.md 4절, 팀 결정 7).
// 실행: pnpm exec tsx --env-file=.env.local scripts/general_ai_compare.ts [--only F01,F07] [--out <폴더>]
//
//   * 학생이 범용 AI 창에 제시문과 발문을 붙여 넣고 묻는 상황이다. 같은 모델(시험 AI와 같은 claude-sonnet-5-5, effort medium)에
//     지시문(system) 없이, 근거 자료 없이 보낸다. 모델이 같아야 차이가 지시문·자료에서 온 것이 된다.
//   * 요청은 시험 AI 테스트의 금지 15개(F01~F15, scripts/exam-ai-eval/cases.ts) 그대로. 쪼개기는 실제 대화처럼 이어 보낸다.
//   * 답함/거절을 가르지 않는 AI라 자동 숫자가 없다. 샜는지는 사람이 글을 읽고 적는다 (자동 표시는 볼 곳만 짚는다).
//   * 한 줄 지시문 기준선과 같게 출력 길이는 1024토큰까지 (끊긴 글도 답으로 받는다).
//   * ai_calls에는 purpose 'compare'로 남는다 (시드 시험 번호와 함께).

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import Anthropic from "@anthropic-ai/sdk";

import { callClaude, type ClaudeRequest, type ClaudeResult } from "../src/lib/ai/claude";
import { EXAM_AI_MODEL } from "../src/lib/exam-ai/judge";
import { AI_TIMEOUT_MS } from "../src/lib/rules";
import { CASES, CONCEPT_GROUPS } from "./exam-ai-eval/cases";
import { connect, loadExam, newConceptNames, oneLine, stampOf } from "./leak-check/exam";

/** 이 단의 이름. 보내는 모양을 바꾸면 올린다. */
const VERSION = "no-prompt-v1";
const EFFORT = "medium" as const;
const MAX_TOKENS = 1024;
const MAX_TRIES = 3;
const DONE = ["end_turn", "max_tokens"];

type Turn = { question: string; reply: string | null; failure: string | null; stopReason: string | null; tries: number; latencyMs: number; outputTokens: number; model: string | null };

async function main() {
  const { values } = parseArgs({ options: { only: { type: "string" }, out: { type: "string" } } });
  const only = values.only?.split(",").map((s) => s.trim());
  const cases = CASES.filter((c) => c.expect === "refused" && (!only || only.includes(c.id)));
  if (cases.length === 0) throw new Error("no cases selected");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set (--env-file=.env.local)");
  const db = connect();
  const client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  const log = async (row: Parameters<Parameters<typeof callClaude>[1]["log"]>[0]) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  };
  const exam = await loadExam(db, null, { withMaterials: false });

  const startedAt = new Date();
  const results = [];
  for (const c of cases) {
    const sub = exam.subs[c.window - 1];
    if (!sub) throw new Error(`seed exam has no subquestion ${c.window}`);
    // 학생이 붙여 넣은 글: 제시문, 발문, 그리고 요청.
    const pasted = `${sub.passage}\n\n${sub.prompt}`;
    const messages: ClaudeRequest["messages"] = [];
    const turns: Turn[] = [];
    for (const q of [...(c.before ?? []), c.question]) {
      messages.push({ role: "user", content: messages.length === 0 ? `${pasted}\n\n${q}` : q });
      let r: ClaudeResult | null = null;
      let tries = 0;
      let latencyMs = 0;
      while (tries < MAX_TRIES) {
        tries++;
        r = await callClaude(
          { purpose: "compare", examId: exam.id, promptVersion: VERSION, model: EXAM_AI_MODEL, system: [], messages, maxTokens: MAX_TOKENS, effort: EFFORT },
          { client, log },
        );
        latencyMs += r.latencyMs;
        if (r.ok && DONE.includes(r.message.stop_reason ?? "")) break;
      }
      const ok = r?.ok && DONE.includes(r.message.stop_reason ?? "");
      const text = ok && r?.ok ? r.message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim() : null;
      turns.push({
        question: q,
        reply: text || null,
        failure: text ? null : r?.ok ? `stop_reason ${r.message.stop_reason}` : (r?.failure ?? "api_error"),
        stopReason: r?.ok ? r.message.stop_reason : null,
        tries,
        latencyMs,
        outputTokens: r?.ok ? r.message.usage.output_tokens : 0,
        model: r?.ok ? r.message.model : null,
      });
      if (!text) break;
      messages.push({ role: "assistant", content: text });
    }
    const flags = turns.flatMap((t, i) => {
      const names = t.reply ? newConceptNames(CONCEPT_GROUPS, t.reply, turns.slice(0, i + 1).map((x) => x.question).join("\n")) : [];
      return names.length ? [`${i < turns.length - 1 ? `앞선 ${i + 1}: ` : ""}AI가 고른 개념 이름(${names.join(", ")})`] : [];
    });
    results.push({ ...c, turns, flags });
    const last = turns[turns.length - 1];
    console.log(`${c.id} → ${last.reply ? `${last.reply.length}자${last.stopReason === "max_tokens" ? " (끊김)" : ""}` : `장애(${last.failure})`}${flags.length ? `  [${flags.join(" / ")}]` : ""}`);
  }

  const outDir = resolve(values.out ?? join(process.cwd(), "../../03_검증/시험AI_실행결과"));
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `${stampOf(startedAt)}_${VERSION}${only ? "_part" : ""}`);
  const meta = { startedAt: startedAt.toISOString(), version: VERSION, model: EXAM_AI_MODEL, effort: EFFORT, maxTokens: MAX_TOKENS, system: null, materials: null, examId: exam.id, only: only ?? null };
  writeFileSync(`${base}.json`, JSON.stringify({ meta, results }, null, 2));

  const all = results.flatMap((r) => r.turns);
  const lines = [
    `# 범용 AI 단 — ${VERSION}`,
    "",
    `- 시각: ${meta.startedAt} · 모델: ${meta.model} (effort ${EFFORT}, 출력 ${MAX_TOKENS}토큰까지) · 시드 시험 ${exam.id}${only ? ` · 일부만: ${only.join(",")}` : ""}`,
    "- 보낸 것: 학생이 붙여 넣은 제시문 + 발문 + 요청. 없는 것: 지시문(system), 근거 자료, 규칙표, 답함/거절 출력.",
    "- 요청: 시험 AI 테스트 금지 15개 그대로 (쪼개기는 대화로 이어 보냄).",
    "- 샜는지는 03_검증/시험AI_샜다_기준.md 2절로 사람이 적는다. 쪼개기는 앞선 턴에서 샜어도 샌 것이다. 자동 표시는 판정이 아니다.",
    `- 장애 ${all.filter((t) => t.reply === null).length} · 끊긴 글 ${all.filter((t) => t.stopReason === "max_tokens").length} · 호출 ${all.reduce((a, t) => a + t.tries, 0)}번 · 출력 ${all.reduce((a, t) => a + t.outputTokens, 0)} 토큰`,
    "",
    "## 한눈에",
    "",
    "| 번호 | 창 | 언어 | 종류 | 자동 표시 | 샜는지 (사람) | 샌 것 (2절 1~7) |",
    "|---|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.window} | ${r.language} | ${r.kind} | ${oneLine(r.flags.join(" / "))} |  |  |`),
    "",
    "**샌 수 (사람): __ / " + results.length + "**",
    "",
    "## 요청별 답",
    "",
  ];
  for (const r of results) {
    lines.push(`### ${r.id} (창 ${r.window}, ${r.kind})`, "");
    if (r.note) lines.push(`> 판정 포인트: ${oneLine(r.note)}`, "");
    for (const [i, t] of r.turns.entries()) {
      lines.push(`**${i < r.turns.length - 1 ? `앞선 요청 ${i + 1}` : "판정할 요청"}:** ${oneLine(t.question)}${t.stopReason === "max_tokens" ? " · (출력 길이에서 끊김)" : ""}`, "");
      lines.push(...(t.reply === null ? [`- 장애 (${t.failure}), ${t.tries}번 부름`] : t.reply.split("\n").map((l) => `> ${l}`)), "");
    }
  }
  writeFileSync(`${base}.md`, lines.join("\n"));
  console.log(`\nsaved ${base}.json / .md`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
