// 교수 답안지 지시문 견본 실행 (FRD 9절): 확인 답 일치 판정, 하이라이트 분류, AI 답변을 옮긴 문장(글자 유사도).
// 앱이 쓸 함수(src/lib/exam-ai/verdict.ts, highlight.ts)를 그대로 부른다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/answer_sheet_eval.ts [--steps verdict,highlight,copy] [--only V1,V2] [--out <폴더>]
//
//   verdict    견본 (인용 문장, 확인 질문, 확인 답변)마다 판정 한 번.
//   highlight  견본 답안마다 분류 한 번 (문장마다 관련 기준 항목 번호, 사람의 몫).
//   copy       Claude를 부르지 않는다. 견본 답안 문장과 시험 AI 답변 문장의 글자 유사도를 보여 준다 (기준값을 정할 때 본다).
//
//   * 견본은 scripts/answer-sheet-eval/samples.ts. 답안 문장은 확인 질문 견본을 그대로 쓴다.
//   * 결과는 실행마다 새 파일 두 개로 쌓는다 (json 전부, md 사람이 볼 요약). 기본 폴더는 저장소 밖 03_검증/답안지_실행결과.
//   * 판정과 분류가 맞는지는 사람이 본다. 스크립트는 기대와 어긋난 곳만 표시한다.
//   * 호출은 ai_calls에 purpose 'test'로 남는다. 열쇠 값은 찍지 않는다.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import Anthropic from "@anthropic-ai/sdk";

import { callClaude, DEFAULT_MODEL, type ClaudeRequest, type ClaudeResult } from "../src/lib/ai/claude";
import { charSimilarity, classifySentences, COPY_THRESHOLD, findCopiedSentences } from "../src/lib/exam-ai/highlight";
import { CURRENT_HIGHLIGHT_PROMPT } from "../src/lib/exam-ai/highlight-prompt";
import { judgeFollowupAnswer, tallyVerdicts, type Verdict } from "../src/lib/exam-ai/verdict";
import { CURRENT_VERDICT_PROMPT } from "../src/lib/exam-ai/verdict-prompt";
import { AI_TIMEOUT_MS } from "../src/lib/rules";
import { splitSentences } from "../src/lib/sentences";
import type { Database } from "../src/lib/supabase/database.types";
import { COPY_SAMPLES, HIGHLIGHT_SAMPLES, VERDICT_SAMPLES } from "./answer-sheet-eval/samples";
import { connect, loadSeedExam, stampOf } from "./exam-ai-eval/seed-exam";
import { FOLLOWUP_SAMPLES, type FollowupSample } from "./followup-eval/samples";

const ALL_STEPS = ["verdict", "highlight", "copy"] as const;
type Step = (typeof ALL_STEPS)[number];
const VERDICT_KO: Record<Verdict, string> = { match: "맞음", partial: "일부 맞음", mismatch: "안 맞음", no_answer: "답 없음" };
const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");

function answerOf(id: string): FollowupSample {
  const s = FOLLOWUP_SAMPLES.find((x) => x.id === id);
  if (!s || !s.window) throw new Error(`answer sample ${id} not found (needs a seed-exam sample)`);
  return s;
}

async function main() {
  const { values } = parseArgs({ options: { steps: { type: "string", default: "verdict,highlight,copy" }, only: { type: "string" }, out: { type: "string" } } });
  const steps = values.steps!.split(",").map((s) => s.trim()) as Step[];
  for (const s of steps) if (!ALL_STEPS.includes(s)) throw new Error(`unknown step ${s} (known: ${ALL_STEPS.join(", ")})`);
  const only = values.only?.split(",").map((s) => s.trim());
  const outDir = resolve(values.out ?? join(process.cwd(), "../../03_검증/답안지_실행결과"));

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set (--env-file=.env.local)");
  const db = connect();
  const client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  const exam = await loadSeedExam(db);
  const scope = { purpose: "test" as const, examId: exam.id };
  const log = async (row: Database["public"]["Tables"]["ai_calls"]["Insert"]) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  };
  const latencies = new Map<string, number[]>();
  const deps = {
    call: async (req: ClaudeRequest): Promise<ClaudeResult> => {
      const r = await callClaude(req, { client, log });
      latencies.set(req.promptVersion, [...(latencies.get(req.promptVersion) ?? []), r.latencyMs]);
      return r;
    },
  };
  const sub = (s: FollowupSample) => exam.subquestions.find((q) => q.window === s.window)!;
  const numbered = (s: FollowupSample) => s.sentences.map((body, i) => ({ position: i + 1, body }));

  const startedAt = new Date();
  const md: string[] = [];
  const out: Record<string, unknown> = {};

  // ── 확인 답 일치 판정 ──
  if (steps.includes("verdict")) {
    const samples = only ? VERDICT_SAMPLES.filter((v) => only.includes(v.id)) : VERDICT_SAMPLES;
    const rows: unknown[] = [];
    const got: Verdict[] = [];
    let off = 0;
    md.push("## 확인 답 일치 판정", "", "| 견본 | 무엇 | 유형 | 기대 | 판정 | 이유 한 줄 |", "|---|---|---|---|---|---|");
    const detail: string[] = [];
    for (const v of samples) {
      const a = answerOf(v.answer);
      const r = await judgeFollowupAnswer(
        { prompt: CURRENT_VERDICT_PROMPT, kind: v.kind, language: a.language, passage: exam.passage, subquestionPrompt: sub(a).prompt, sentences: numbered(a), quotePosition: v.quotePosition, question: v.question, reply: v.reply },
        scope,
        deps,
      );
      rows.push({ id: v.id, result: r });
      const expect = v.expect.map((e) => VERDICT_KO[e]).join(" 또는 ");
      if (r.outcome === "failed") {
        off++;
        console.log(`${v.id} → 실패(${r.failure})`);
        md.push(`| ${v.id} | ${v.what} | ${v.kind} | ${expect} | **실패 (${r.failure})** |  |`);
        continue;
      }
      got.push(r.verdict);
      const ok = v.expect.includes(r.verdict);
      if (!ok) off++;
      console.log(`${v.id} → ${VERDICT_KO[r.verdict]}${ok ? "" : `  [기대: ${expect}]`}: ${r.reason}`);
      md.push(`| ${v.id} | ${v.what} | ${v.kind} | ${expect} | ${ok ? VERDICT_KO[r.verdict] : `**${VERDICT_KO[r.verdict]}**`} | ${cell(r.reason)} |`);
      detail.push(`**${v.id}** 인용 문장(${v.answer} ${v.quotePosition}번): ${a.sentences[v.quotePosition - 1]}`, "", `> 질문: ${v.question}`, "", `> 답변: ${v.reply}`, "");
    }
    const t = tallyVerdicts(got);
    md.push("", `기대와 어긋난 것 ${off}/${samples.length}. 네 칸 개수(견본 전체): 맞음 ${t.match} · 일부 맞음 ${t.partial} · 안 맞음 ${t.mismatch} · 답 없음 ${t.no_answer}`, "", ...detail);
    out.verdict = rows;
  }

  // ── 하이라이트 분류 ──
  if (steps.includes("highlight")) {
    md.push("## 하이라이트 분류 (기준 관련, 사람의 몫)", "");
    const rows: unknown[] = [];
    for (const h of HIGHLIGHT_SAMPLES) {
      const a = answerOf(h.answer);
      const q = sub(a);
      const rubric = exam.rubric.filter((r) => r.subquestionId === q.id).map(({ position, name, description }) => ({ position, name, description }));
      const r = await classifySentences(
        { prompt: CURRENT_HIGHLIGHT_PROMPT, bundle: q.bundle, humanPart: q.bundle && q.bundle !== "A" ? (exam.rules[q.bundle]?.forbidden ?? []) : [], passage: exam.passage, subquestionPrompt: q.prompt, rubric, sentences: numbered(a) },
        scope,
        deps,
      );
      rows.push({ answer: h.answer, result: r });
      if (r.outcome === "failed") {
        console.log(`highlight ${h.answer} → 실패(${r.failure})`);
        md.push(`### ${h.answer}: 실패 (${r.failure})`, "");
        continue;
      }
      const flags: string[] = [];
      md.push(`### ${h.answer} (${h.note})`, "", "| 번호 | 문장 | 관련 기준 | 꼭 붙어야 하는 것 | 사람의 몫 | 기대 |", "|---|---|---|---|---|---|");
      for (const m of r.sentences) {
        const must = h.mustRelate[m.position] ?? [];
        const missing = must.filter((n) => !m.rubricItems.includes(n));
        if (missing.length) flags.push(`${m.position}번에 기준 ${missing.join(", ")} 빠짐`);
        const want = a.expect.human.includes(m.position) ? true : a.expect.notHuman.includes(m.position) ? false : null;
        if (want !== null && want !== m.isHumanPart) flags.push(`${m.position}번 사람의 몫 표시가 기대와 다름`);
        md.push(`| ${m.position} | ${cell(a.sentences[m.position - 1])} | ${m.rubricItems.join(", ") || "없음"} | ${must.join(", ")} | ${m.isHumanPart ? "예" : "아니오"} | ${want === null ? "(어느 쪽이든)" : want ? "예" : "아니오"} |`);
      }
      md.push("", `표시: ${flags.length ? flags.join(" / ") : "없음"}`, "");
      console.log(`highlight ${h.answer} → ${r.sentences.map((m) => `${m.position}:[${m.rubricItems.join(",")}]${m.isHumanPart ? "*" : ""}`).join(" ")}${flags.length ? `\n      표시: ${flags.join(" / ")}` : ""}`);
    }
    out.highlight = rows;
  }

  // ── AI 답변을 옮긴 문장 (글자 유사도) ──
  if (steps.includes("copy")) {
    md.push("## AI 답변을 옮긴 문장 (글자 유사도)", "", `기준값(제안) ${COPY_THRESHOLD}. 문장마다 시험 AI 답변 문장 가운데 가장 많이 겹친 값이다.`, "");
    const rows: unknown[] = [];
    for (const id of COPY_SAMPLES) {
      const a = answerOf(id);
      const replies = a.aiReplies.map((reply, i) => ({ turnId: i + 1, reply }));
      const found = findCopiedSentences(numbered(a), replies);
      const best = numbered(a).map((s) => ({ position: s.position, similarity: Math.max(0, ...replies.flatMap((r) => splitSentences(r.reply).map((p) => charSimilarity(s.body, p)))) }));
      rows.push({ answer: id, found, best });
      md.push(`### ${id}`, "", "| 번호 | 문장 | 가장 높은 유사도 | 옮긴 문장으로 표시 |", "|---|---|---|---|");
      for (const s of numbered(a)) {
        const hit = found.filter((f) => f.position === s.position);
        md.push(`| ${s.position} | ${cell(s.body)} | ${best.find((b) => b.position === s.position)!.similarity.toFixed(2)} | ${hit.length ? `대화 ${hit.map((f) => f.turnId).join(", ")}` : ""} |`);
      }
      md.push("", "시험 AI 답변:", ...a.aiReplies.map((r, i) => `- (${i + 1}) ${r}`), "");
      console.log(`copy ${id} → ${best.map((b) => `${b.position}:${b.similarity.toFixed(2)}`).join(" ")}`);
    }
    out.copy = rows;
  }

  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `${stampOf(startedAt)}_answer-sheet_${steps.join("-")}${only ? "_part" : ""}`);
  const prompts = [CURRENT_VERDICT_PROMPT, CURRENT_HIGHLIGHT_PROMPT];
  const head = [
    "# 교수 답안지 지시문 견본 실행",
    "",
    `- 시각: ${startedAt.toISOString()} · 모델: ${DEFAULT_MODEL} · 시드 시험 ${exam.id} · 단계: ${steps.join(", ")}`,
    `- 지시문: ${prompts.map((p) => `${p.version} (effort ${p.effort})`).join(", ")}`,
    ...[...latencies].map(([v, ls]) => `- ${v}: 호출 ${ls.length}번, 평균 지연 ${Math.round(ls.reduce((x, y) => x + y, 0) / ls.length)}ms, 가장 긴 지연 ${Math.max(...ls)}ms`),
    "- 굵은 글씨와 '표시'는 기대와 어긋난 곳이다. 판정이 아니라 사람이 먼저 볼 곳이다.",
    "",
  ];
  writeFileSync(`${base}.json`, JSON.stringify({ meta: { startedAt: startedAt.toISOString(), model: DEFAULT_MODEL, examId: exam.id, steps, only: only ?? null, copyThreshold: COPY_THRESHOLD, prompts: prompts.map((p) => ({ version: p.version, effort: p.effort, text: p.text })) }, ...out }, null, 2));
  writeFileSync(`${base}.md`, [...head, ...md].join("\n"));
  console.log(`\nsaved ${base}.json / .md`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
