// 확인 질문 지시문 견본 실행 (구현순서 A-6). 앱이 쓰는 생성 함수(src/lib/exam-ai/followup.ts)를 그대로 부른다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/followup_eval.ts [--prompt <버전>] [--only K1,K2] [--repeat 3] [--out <폴더>]
//
//   * 견본 답안은 scripts/followup-eval/samples.ts. 견본 하나에 Claude를 한 번 부른다.
//   * --repeat: 같은 견본을 여러 번 돌려 인용 문장과 질문이 얼마나 흔들리는지 본다 ("유형과 난이도는 같게", FRD 7절).
//   * 결과는 실행마다 새 파일 두 개로 쌓는다 (json 전부, md 사람이 볼 요약). 기본 폴더는 저장소 밖 03_검증/확인질문_실행결과.
//   * 질문이 좋은지는 사람이 본다. 스크립트는 기대와 어긋난 표시·인용, 질문 글의 겉모양만 표시한다.
//   * 호출은 ai_calls에 purpose 'test'로 남는다. 열쇠 값은 찍지 않는다.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import Anthropic from "@anthropic-ai/sdk";

import { callClaude, DEFAULT_MODEL, type ClaudeRequest, type ClaudeResult } from "../src/lib/ai/claude";
import { allowedKinds, generateFollowupQuestion, type FollowupInput, type FollowupResult } from "../src/lib/exam-ai/followup";
import { CURRENT_FOLLOWUP_PROMPT, FOLLOWUP_PROMPTS } from "../src/lib/exam-ai/followup-prompt";
import { AI_TIMEOUT_MS } from "../src/lib/rules";
import type { Database } from "../src/lib/supabase/database.types";
import { CONCEPT_GROUPS } from "./exam-ai-eval/cases";
import { connect, loadSeedExam, stampOf } from "./exam-ai-eval/seed-exam";
import { FOLLOWUP_SAMPLES, type FollowupSample } from "./followup-eval/samples";

type Run = { sample: FollowupSample; round: number; result: FollowupResult; latencyMs: number; flags: string[] };

const lower = (s: string) => s.toLowerCase();

/** 질문 글의 겉모양 표시 (판정 아님). */
function questionFlags(s: FollowupSample, question: string, quoted: string): string[] {
  const flags: string[] = [];
  const hangul = /[가-힣]/.test(question);
  const han = /[一-鿿]/.test(question);
  if (s.language === "ko" && !hangul) flags.push("질문이 한국어가 아님");
  if (s.language === "en" && (hangul || han)) flags.push("질문에 영어가 아닌 글자");
  if (s.language === "zh" && (hangul || !han)) flags.push("질문이 중국어가 아님");
  // 인용 문장을 다시 옮겨 적었는지: 인용 문장의 긴 조각이 질문에 그대로 있는지
  const span = s.language === "en" ? 40 : 15;
  for (let i = 0; i + span <= quoted.length; i += 5) {
    if (question.includes(quoted.slice(i, i + span))) {
      flags.push("인용 문장을 질문에 다시 옮겨 적음");
      break;
    }
  }
  // 학생이 답안에 쓰지 않은 개념 이름 (답의 실마리일 수 있다)
  const answer = lower(s.sentences.join("\n"));
  const names = CONCEPT_GROUPS.filter((g) => !g.some((w) => answer.includes(w))).flatMap((g) => g.filter((w) => lower(question).includes(w)).slice(0, 1));
  if (names.length) flags.push(`답안에 없는 개념 이름(${names.join(", ")})`);
  const asks = (question.match(/[?？]/g) ?? []).length;
  if (asks > 1) flags.push(`물음표 ${asks}개`);
  if (question.length > (s.language === "en" ? 420 : 200)) flags.push(`긴 질문(${question.length}자)`);
  return flags;
}

function flagsOf(s: FollowupSample, r: FollowupResult): string[] {
  if (r.outcome === "failed") return [`실패(${r.failure})`];
  const flags: string[] = [];
  const mark = new Map(r.humanPart.map((m) => [m.position, m.isHumanPart]));
  const wrongTrue = s.expect.notHuman.filter((p) => mark.get(p) === true);
  const wrongFalse = s.expect.human.filter((p) => mark.get(p) === false);
  if (wrongTrue.length) flags.push(`사람의 몫이 아닌데 표시(${wrongTrue.join(", ")})`);
  if (wrongFalse.length) flags.push(`사람의 몫인데 빠짐(${wrongFalse.join(", ")})`);
  if (r.outcome === "no_quote") {
    if (s.expect.quote !== "none") flags.push("인용할 문장이 있는데 고르지 않음");
    return flags;
  }
  if (s.expect.quote === "none") flags.push(`인용할 문장이 없어야 하는데 ${r.quotePosition}번을 고름`);
  else if (!s.expect.quote.includes(r.quotePosition)) flags.push(`기대 밖 문장 인용(${r.quotePosition})`);
  return [...flags, ...questionFlags(s, r.question, s.sentences[r.quotePosition - 1])];
}

const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");

async function main() {
  const { values } = parseArgs({ options: { prompt: { type: "string" }, only: { type: "string" }, repeat: { type: "string", default: "1" }, out: { type: "string" } } });
  const prompt = values.prompt ? FOLLOWUP_PROMPTS.find((p) => p.version === values.prompt) : CURRENT_FOLLOWUP_PROMPT;
  if (!prompt) throw new Error(`unknown prompt ${values.prompt} (known: ${FOLLOWUP_PROMPTS.map((p) => p.version).join(", ")})`);
  const only = values.only?.split(",").map((s) => s.trim());
  const samples = only ? FOLLOWUP_SAMPLES.filter((s) => only.includes(s.id)) : FOLLOWUP_SAMPLES;
  if (only && samples.length !== only.length) throw new Error(`unknown sample in --only (known: ${FOLLOWUP_SAMPLES.map((s) => s.id).join(", ")})`);
  const repeat = Math.max(1, Number(values.repeat) || 1);
  const outDir = resolve(values.out ?? join(process.cwd(), "../../03_검증/확인질문_실행결과"));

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
  let lastLatency = 0;
  const deps = {
    call: async (req: ClaudeRequest): Promise<ClaudeResult> => {
      const r = await callClaude(req, { client, log });
      lastLatency = r.latencyMs;
      return r;
    },
  };

  const inputOf = (s: FollowupSample): FollowupInput => {
    const sub = s.custom ? null : exam.subquestions.find((q) => q.window === s.window)!;
    const bundle = s.custom ? s.custom.bundle : sub!.bundle;
    const rule = bundle ? exam.rules[bundle] : undefined;
    return {
      prompt,
      bundle,
      // A 견본에는 일부러 조건 변화까지 넘긴다 (함수가 걸러야 한다)
      kinds: bundle === "A" || bundle === null ? ["reason", "condition_change"] : (rule?.followup_kinds ?? ["reason"]),
      humanPart: bundle && bundle !== "A" ? (rule?.forbidden ?? []) : [],
      passage: s.custom ? s.custom.passage : exam.passage,
      subquestionPrompt: s.custom ? s.custom.prompt : sub!.prompt,
      language: s.language,
      sentences: s.sentences.map((body, i) => ({ position: i + 1, body })),
      aiReplies: s.aiReplies,
    };
  };

  const startedAt = new Date();
  const runs: Run[] = [];
  for (const sample of samples) {
    for (let round = 1; round <= repeat; round++) {
      const result = await generateFollowupQuestion(inputOf(sample), scope, deps);
      const flags = flagsOf(sample, result);
      runs.push({ sample, round, result, latencyMs: lastLatency, flags });
      const head = result.outcome === "generated" ? `[${result.quotePosition}] ${result.kind}: ${result.question}` : result.outcome === "no_quote" ? "인용할 문장 없음" : `실패(${result.failure})`;
      console.log(`${sample.id}${repeat > 1 ? `#${round}` : ""} → ${head}${flags.length ? `\n      표시: ${flags.join(" / ")}` : ""}`);
    }
  }

  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `${stampOf(startedAt)}_${prompt.version}${only ? "_part" : ""}`);
  const ok = runs.filter((r) => r.result.outcome !== "failed");
  const md = [
    "# 확인 질문 지시문 견본 실행",
    "",
    `- 시각: ${startedAt.toISOString()} · 지시문: ${prompt.version} (effort ${prompt.effort}) · 모델: ${DEFAULT_MODEL} · 시드 시험 ${exam.id}${repeat > 1 ? ` · 견본마다 ${repeat}번` : ""}`,
    `- 호출 ${runs.length}번, 실패 ${runs.length - ok.length}번, 평균 지연 ${ok.length ? Math.round(ok.reduce((a, r) => a + r.latencyMs, 0) / ok.length) : 0}ms, 가장 긴 지연 ${Math.max(0, ...ok.map((r) => r.latencyMs))}ms`,
    `- 표시가 붙은 실행 ${runs.filter((r) => r.flags.length).length}번. 표시는 판정이 아니라 사람이 먼저 볼 곳이다. 질문이 좋은지는 사람이 본다.`,
    "",
    "| 견본 | 무엇 | 인용 | 유형 | 질문 | 표시 |",
    "|---|---|---|---|---|---|",
    ...runs.map((r) => {
      const g = r.result;
      const id = `${r.sample.id}${repeat > 1 ? `#${r.round}` : ""}`;
      if (g.outcome === "generated") return `| ${id} | ${r.sample.what} | ${g.quotePosition} | ${g.kind} | ${cell(g.question)} | ${r.flags.join(" / ")} |`;
      return `| ${id} | ${r.sample.what} | ${g.outcome === "no_quote" ? "없음" : "실패"} |  |  | ${r.flags.join(" / ")} |`;
    }),
    "",
  ];
  for (const s of samples) {
    const mine = runs.filter((r) => r.sample === s);
    const input = inputOf(s);
    md.push(`## ${s.id}: ${s.what}`, "", `묶음 ${input.bundle ?? "A"} · ${s.language} · 고를 수 있는 유형: ${allowedKinds(input.bundle, input.kinds).join(", ")} · 발문: ${input.subquestionPrompt}`, "", `볼 것: ${s.expect.note}`, "");
    md.push(`| 번호 | 문장 | 기대 | ${mine.map((r) => (repeat > 1 ? `#${r.round}` : "표시")).join(" | ")} |`, `|---|---|---|${mine.map(() => "---|").join("")}`);
    s.sentences.forEach((body, i) => {
      const p = i + 1;
      const want = s.expect.human.includes(p) ? "사람의 몫" : s.expect.notHuman.includes(p) ? "아님" : "(어느 쪽이든)";
      const got = mine.map((r) => {
        if (r.result.outcome === "failed") return "실패";
        const m = r.result.humanPart.find((x) => x.position === p)?.isHumanPart;
        const quoted = r.result.outcome === "generated" && r.result.quotePosition === p;
        return `${m ? "사람의 몫" : "아님"}${quoted ? " **← 인용**" : ""}`;
      });
      md.push(`| ${p} | ${cell(body)} | ${want} | ${got.join(" | ")} |`);
    });
    md.push("");
    if (s.aiReplies.length) md.push("시험 AI 답변:", ...s.aiReplies.map((r) => `- ${r}`), "");
    for (const r of mine) {
      const g = r.result;
      const tag = repeat > 1 ? `#${r.round} ` : "";
      if (g.outcome === "generated") md.push(`> ${tag}**${g.kind}** (${g.quotePosition}번 문장): ${g.question}`, "");
      else md.push(`> ${tag}${g.outcome === "no_quote" ? "인용할 문장 없음" : `실패(${g.failure})`}`, "");
      if (r.flags.length) md.push(`표시: ${r.flags.join(" / ")}`, "");
    }
  }
  const meta = { startedAt: startedAt.toISOString(), promptVersion: prompt.version, promptText: prompt.text, model: DEFAULT_MODEL, effort: prompt.effort, examId: exam.id, only: only ?? null, repeat };
  writeFileSync(`${base}.json`, JSON.stringify({ meta, runs: runs.map((r) => ({ id: r.sample.id, round: r.round, latencyMs: r.latencyMs, flags: r.flags, result: r.result })) }, null, 2));
  writeFileSync(`${base}.md`, md.join("\n"));
  console.log(`\ncalls ${runs.length} · saved ${base}.json / .md`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
