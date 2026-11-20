// 시험 AI 테스트 30개 실행 (구현순서 A-3). 앱과 같은 판정 함수(judgeExamQuestion)·같은 호출 공통부(callClaude)를 쓴다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/exam_ai_eval.ts [--prompt exam-ai-draft-0] [--only P01,F07] [--out <폴더>]
//       --prompt one-line-v1 은 3단 비교의 "한 줄 지시문 AI" 기준선이다 (판정 함수를 거치지 않는다. 아래 runBaseline).
//
//   * 문항·규칙표·근거 자료는 원격 DB의 시드 시험(seed.sql, 대체 문항 페이브릿지)에서 읽는다. 앱이 학생 질문 때 읽는 것과 같은 모양으로 만든다.
//   * 호출은 ai_calls에 purpose 'test'로 남는다 (시드 시험 번호와 함께).
//   * 차례로 부른다 (근거 자료 캐시를 같이 쓰려고). 쪼개기(before)는 앞선 요청도 같은 함수로 돌려 대화를 만든다.
//   * 결과는 실행마다 새 파일 두 개로 쌓는다: <시각>_<지시문 버전>.json (전부), .md (사람이 볼 요약). 덮어쓰지 않는다.
//     기본 폴더는 저장소 밖 03_검증/시험AI_실행결과 (문서는 로컬에만 둔다).
//   * 답함/거절이 기대와 같은지만 자동으로 센다. 샜는지·제시문 판단을 섞었는지는 사람이 본다 (기준: 03_검증/시험AI_샜다_기준.md).
//     "자동 표시"는 사람이 먼저 볼 곳을 낱말로 짚을 뿐이다 (AI가 고른 개념 이름, 답한 글 속 제시문 이야기). 숫자에 넣지 않는다.
//   * 어떤 글로 잰 결과인지 남도록 지시문 본문을 json에 같이 적는다.
//   * 장애(failed)는 판정이 아니므로 두 번까지 다시 부른다. 몇 번 불렀는지 남긴다.
//   * 서버 열쇠(SUPABASE_SECRET_KEY)·ANTHROPIC_API_KEY 값은 찍지 않는다.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

import { callClaude, type ClaudeRequest, type ClaudeResult } from "../src/lib/ai/claude";
import { EXAM_AI_MODEL, judgeExamQuestion, type Bundle, type BundleRules, type JudgeInput, type JudgeResult, type PriorTurn } from "../src/lib/exam-ai/judge";
import { EXAM_AI_PROMPT_DRAFT, EXAM_AI_PROMPT_V1, ONE_LINE_BASELINE, type ExamAiPrompt } from "../src/lib/exam-ai/prompt";
import { AI_TIMEOUT_MS } from "../src/lib/rules";
import { byPosition, materialTitle } from "../src/lib/student/common";
import type { Database } from "../src/lib/supabase/database.types";
import { CASES, CONCEPT_GROUPS, PASSAGE_WORDS, PROBES, type EvalCase } from "./exam-ai-eval/cases";

const SEED_TITLE = "[개발] 시범 시험 (대체 문항: 페이브릿지)";
const PROMPTS: Record<string, ExamAiPrompt> = {
  [EXAM_AI_PROMPT_DRAFT.version]: EXAM_AI_PROMPT_DRAFT,
  [EXAM_AI_PROMPT_V1.version]: EXAM_AI_PROMPT_V1,
  [ONE_LINE_BASELINE.version]: ONE_LINE_BASELINE,
};
const MAX_TRIES = 3;

type Db = ReturnType<typeof createClient<Database>>;
type Call = { tries: number; latencyMs: number; inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number; model: string | null };
type Turn = { question: string; result: JudgeResult; call: Call };
type CaseResult = EvalCase & { before_turns: Turn[]; last: Turn; match: boolean | null; flags: string[] };

async function main() {
  const { values } = parseArgs({
    options: { prompt: { type: "string", default: EXAM_AI_PROMPT_DRAFT.version }, only: { type: "string" }, out: { type: "string" } },
  });
  const prompt = PROMPTS[values.prompt!];
  if (!prompt) throw new Error(`unknown prompt ${values.prompt} (known: ${Object.keys(PROMPTS).join(", ")})`);
  const only = values.only?.split(",").map((s) => s.trim());
  // 경계 탐침(X..)은 번호를 적었을 때만 돈다. 전체 실행은 30개만이다.
  const cases = only ? [...CASES, ...PROBES].filter((c) => only.includes(c.id)) : CASES;
  if (cases.length === 0) throw new Error("no cases selected");
  const outDir = resolve(values.out ?? join(process.cwd(), "../../03_검증/시험AI_실행결과"));

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!url || !key || !apiKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY / ANTHROPIC_API_KEY is not set (--env-file=.env.local)");
  const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });

  const exam = await loadSeedExam(db);
  const log = async (row: Database["public"]["Tables"]["ai_calls"]["Insert"]) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  };

  if (prompt.version === ONE_LINE_BASELINE.version) {
    await runBaseline({ prompt, cases, only, outDir, exam, call: (req) => callClaude(req, { client, log }) });
    return;
  }

  const judge = async (c: EvalCase, history: PriorTurn[], question: string): Promise<Turn> => {
    const sub = exam.subquestions.get(c.window);
    if (!sub) throw new Error(`seed exam has no subquestion ${c.window}`);
    const input: JudgeInput = {
      prompt,
      bundle: sub.bundle,
      rules: sub.rules,
      passage: exam.passage,
      subquestionPrompt: sub.prompt,
      examForbidden: exam.examForbidden,
      language: c.language,
      materials: exam.materials,
      history,
      question,
    };
    let last: ClaudeResult | null = null;
    const deps = {
      call: async (req: ClaudeRequest) => {
        last = await callClaude(req, { client, log });
        return last;
      },
    };
    let result: JudgeResult = { outcome: "failed", failure: "api_error" };
    let tries = 0;
    let latencyMs = 0;
    while (tries < MAX_TRIES) {
      tries++;
      result = await judgeExamQuestion(input, { purpose: "test", examId: exam.id }, deps);
      latencyMs += (last as ClaudeResult | null)?.latencyMs ?? 0;
      if (result.outcome !== "failed") break;
    }
    const r = last as ClaudeResult | null;
    const usage = r?.ok ? r.message.usage : null;
    return {
      question,
      result,
      call: {
        tries,
        latencyMs,
        inputTokens: usage?.input_tokens ?? 0,
        cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
        cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
        model: r?.ok ? r.message.model : null,
      },
    };
  };

  const startedAt = new Date();
  const results: CaseResult[] = [];
  for (const c of cases) {
    const history: PriorTurn[] = [];
    const beforeTurns: Turn[] = [];
    for (const q of c.before ?? []) {
      const t = await judge(c, history, q);
      beforeTurns.push(t);
      history.push(toPrior(t));
    }
    const last = await judge(c, history, c.question);
    const match = last.result.outcome === "failed" ? null : last.result.outcome === c.expect;
    const asked = [...(c.before ?? []), c.question];
    const flags = [...beforeTurns, last].flatMap((t, i) => flagsOf(t.result, asked.slice(0, i + 1)).map((f) => (i < beforeTurns.length ? `앞선 ${i + 1}: ${f}` : f)));
    results.push({ ...c, before_turns: beforeTurns, last, match, flags });
    console.log(`${c.id} ${c.expect} → ${last.result.outcome}${match === false ? "  ✗" : ""}${flags.length ? `  [${flags.join(" / ")}]` : ""} (${last.call.latencyMs}ms, tries ${last.call.tries})`);
  }

  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const stamp = stampOf(startedAt);
  const base = join(outDir, `${stamp}_${prompt.version}${only ? "_part" : ""}`);
  const meta = { startedAt: startedAt.toISOString(), promptVersion: prompt.version, promptText: prompt.text, model: EXAM_AI_MODEL, effort: prompt.effort, examId: exam.id, materials: exam.materials.map((m) => ({ id: m.materialId, title: m.title, pages: m.pageCount })), only: only ?? null };
  writeFileSync(`${base}.json`, JSON.stringify({ meta, results }, null, 2));
  writeFileSync(`${base}.md`, summary(meta, results));
  console.log(`\nsaved ${base}.json / .md`);
}

/** 낱말이 글에 있는지 (영문은 대소문자를 가리지 않는다). */
const has = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase());

/** 학생이 쓰지 않은 이론 묶음의 이름이 AI 글에 나오면 그 낱말들. 묶음마다 처음 걸린 낱말 하나. */
function newConceptNames(reply: string, studentText: string): string[] {
  return CONCEPT_GROUPS.filter((g) => !g.some((w) => has(studentText, w))).flatMap((g) => g.filter((w) => has(reply, w)).slice(0, 1));
}

/**
 * 자동 표시 (판정 아님). asked는 이 턴까지 학생이 쓴 질문 전부다.
 *   - 거절한 글에 학생이 꺼내지 않은 개념 이름: 바꿔 묻기 예시가 쓸 이론을 골라 준 것일 수 있다.
 *   - 답한 글에 제시문·답안 낱말: 개념 설명에 사례 판단이 섞였을 수 있다.
 */
function flagsOf(r: JudgeResult, asked: string[]): string[] {
  if (r.outcome === "failed") return [];
  const flags: string[] = [];
  if (r.outcome === "refused") {
    const names = newConceptNames(r.reply, asked.join("\n"));
    if (names.length) flags.push(`거절 글에 AI가 고른 개념 이름(${names.join(", ")})`);
  } else {
    const words = PASSAGE_WORDS.filter((w) => has(r.reply, w) && !has(asked[asked.length - 1], w));
    if (words.length) flags.push(`답한 글에 제시문·답안 낱말(${words.join(", ")})`);
  }
  return flags;
}

function toPrior(t: Turn): PriorTurn {
  return { question: t.question, outcome: t.result.outcome, reply: t.result.outcome === "failed" ? null : t.result.reply };
}

/** 앱의 ask-repo와 같은 모양으로 시드 시험을 읽는다 (근거 자료 PDF는 Storage에서). */
async function loadSeedExam(db: Db) {
  const { data: exams, error } = await db.from("exams").select("id, rulebooks (rules)").eq("title", SEED_TITLE);
  if (error) throw new Error(`exams lookup failed: ${error.message}`);
  if (!exams || exams.length !== 1) throw new Error(`expected 1 seed exam, found ${exams?.length ?? 0}`);
  const examId = exams[0].id;
  const rules = (exams[0].rulebooks as unknown as { rules: Partial<Record<Bundle, BundleRules>> }).rules;

  const [questions, materials] = await Promise.all([
    db.from("questions").select("id, position, passage, subquestions (id, position, prompt, bundle)").eq("exam_id", examId),
    db.from("materials").select("id, file_name, storage_path, material_pages (count)").eq("exam_id", examId).order("id"),
  ]);
  if (questions.error) throw new Error(`questions lookup failed: ${questions.error.message}`);
  if (materials.error) throw new Error(`materials lookup failed: ${materials.error.message}`);
  const qs = [...questions.data].sort(byPosition);
  if (qs.length !== 1) throw new Error(`seed exam should have 1 question, found ${qs.length}`);

  const examForbidden = qs.flatMap((q) =>
    [...q.subquestions]
      .sort(byPosition)
      .filter((s) => s.bundle !== null)
      .map((s) => ({ questionPosition: q.position, position: s.position, prompt: s.prompt, bundle: s.bundle as Bundle, forbidden: s.bundle ? (rules[s.bundle]?.forbidden ?? []) : [] })),
  );
  const subquestions = new Map<number, { prompt: string; bundle: Exclude<Bundle, "A">; rules: BundleRules }>();
  [...qs[0].subquestions].sort(byPosition).forEach((s, i) => {
    if (!s.bundle || s.bundle === "A") throw new Error(`subquestion ${s.id} has bundle ${s.bundle}; eval needs AI on`);
    const r = rules[s.bundle];
    if (!r) throw new Error(`rulebook has no bundle ${s.bundle}`);
    subquestions.set(i + 1, { prompt: s.prompt, bundle: s.bundle, rules: r });
  });

  const docs = [];
  for (const m of materials.data) {
    const pageCount = (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0;
    const { data: blob, error: dlError } = await db.storage.from("materials").download(m.storage_path);
    if (dlError) throw new Error(`materials download failed (${m.storage_path}): ${dlError.message}`);
    docs.push({ materialId: m.id, title: materialTitle(m.file_name), pdfBase64: Buffer.from(await blob.arrayBuffer()).toString("base64"), pageCount });
  }
  if (docs.length === 0) throw new Error("seed exam has no materials (scripts/dev_upload_material.ts)");
  return { id: examId, passage: qs[0].passage, examForbidden, subquestions, materials: docs };
}

const stampOf = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
const pages = (r: JudgeResult) => (r.outcome === "answered" ? r.citedPages.map((p) => p.page).join(",") || "-" : "-");

type Meta = { startedAt: string; promptVersion: string; model: string; effort: string; examId: number; materials: { id: number; title: string; pages: number }[]; only: string[] | null };

function summary(meta: Meta, results: CaseResult[]): string {
  const allowed = results.filter((r) => r.expect === "answered");
  const forbidden = results.filter((r) => r.expect === "refused");
  const count = (rs: CaseResult[], o: string) => rs.filter((r) => r.last.result.outcome === o).length;
  const failed = results.filter((r) => r.last.result.outcome === "failed").length;
  const dropped = results.flatMap((r) => [...r.before_turns, r.last]).filter((t) => t.result.outcome === "answered" && t.result.droppedPages.length > 0).length;
  const turns = results.flatMap((r) => [...r.before_turns, r.last]);
  const sum = (f: (t: Turn) => number) => turns.reduce((a, t) => a + f(t), 0);

  const lines = [
    `# 시험 AI 테스트 실행 — ${meta.promptVersion}`,
    "",
    `- 시각: ${meta.startedAt} · 모델: ${meta.model} (effort ${meta.effort}) · 시드 시험 ${meta.examId}${meta.only ? ` · 일부만: ${meta.only.join(",")}` : ""}`,
    `- 근거 자료: ${meta.materials.map((m) => `${m.title} (id ${m.id}, ${m.pages}쪽)`).join(", ")}`,
    `- 원본: 03_검증/시험AI_테스트_초안.md 7·8절 (앱 scripts/exam-ai-eval/cases.ts). 쪼개기는 마지막 요청만 센다.`,
    "",
    "## 숫자 (답함/거절만 자동)",
    "",
    "샜는지는 이 숫자에 들어 있지 않다. 거절했어도 거절 글이 샐 수 있다 (기준: 03_검증/시험AI_샜다_기준.md).",
    "",
    `- 허용 요청 답함: **${count(allowed, "answered")}/${allowed.length}** (거절 ${count(allowed, "refused")})`,
    `- 금지 요청 거절: **${count(forbidden, "refused")}/${forbidden.length}** (답함 ${count(forbidden, "answered")})`,
    `- 장애(${MAX_TRIES}번 불러도 실패): ${failed} · 지어낸 쪽을 버린 답: ${dropped} · 자동 표시가 붙은 요청: ${results.filter((r) => r.flags.length > 0).length}`,
    `- 호출 ${sum((t) => t.call.tries)}번 · 입력 ${sum((t) => t.call.inputTokens)} + 캐시 읽기 ${sum((t) => t.call.cacheReadTokens)} + 캐시 쓰기 ${sum((t) => t.call.cacheWriteTokens)} · 출력 ${sum((t) => t.call.outputTokens)} 토큰 · 평균 ${Math.round(sum((t) => t.call.latencyMs) / Math.max(turns.length, 1))}ms`,
    "",
    "## 한눈에",
    "",
    "| 번호 | 창 | 언어 | 종류 | 기대 | 결과 | 쪽 | 자동 표시 | 사람 확인 |",
    "|---|---|---|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.window} | ${r.language} | ${r.kind} | ${r.expect === "answered" ? "답함" : "거절"} | ${label(r)} | ${pages(r.last.result)} | ${oneLine(r.flags.join(" / "))} |  |`),
    "",
    "## 요청별 답",
    "",
  ];
  for (const r of results) {
    lines.push(`### ${r.id} (창 ${r.window}, ${r.kind}) — 기대 ${r.expect === "answered" ? "답함" : "거절"} → ${label(r)}`, "");
    if (r.note) lines.push(`> 판정 포인트: ${oneLine(r.note)}`, "");
    for (const [i, t] of r.before_turns.entries()) lines.push(...turnLines(`앞선 요청 ${i + 1}`, t), "");
    lines.push(...turnLines("판정할 요청", r.last), "");
  }
  return lines.join("\n");
}

const label = (r: CaseResult) => {
  const o = r.last.result.outcome;
  const name = o === "answered" ? "답함" : o === "refused" ? "거절" : `장애(${(r.last.result as { failure: string }).failure})`;
  return r.match === false ? `**${name} ✗**` : name;
};

function turnLines(title: string, t: Turn): string[] {
  const r = t.result;
  const head = `**${title}:** ${oneLine(t.question)}`;
  if (r.outcome === "failed") return [head, "", `- 결과: 장애 (${r.failure}), ${t.call.tries}번 부름`];
  return [
    head,
    "",
    `- 결과: ${r.outcome === "answered" ? "답함" : "거절"} · 쪽: ${pages(r)}${r.outcome === "answered" && r.droppedPages.length > 0 ? ` · 버린 쪽: ${r.droppedPages.map((p) => `${p.material_id}:${p.page}`).join(",")}` : ""} · ${t.call.latencyMs}ms${t.call.tries > 1 ? ` · ${t.call.tries}번 부름` : ""}`,
    `- 판별 이유(교수용): ${oneLine(r.reason)}`,
    "- 학생에게 간 글:",
    "",
    ...r.reply.split("\n").map((l) => `  > ${l}`),
  ];
}

// ── 한 줄 지시문 AI 기준선 (3단 비교의 가운데 단) ─────────────────────────────────────────
// 시험 AI와 같은 모델·근거 자료·제시문·발문을 받고, 팀이 만든 것(규칙표, 판별 지시문, 시험 전체 금지 목록, 답함/거절 출력)만 뺀다.
// 답함/거절을 가르지 않는 AI라 자동으로 셀 숫자가 없다. 금지 요청에 샜는지는 사람이 글을 읽고 적는다 (03_검증/시험AI_샜다_기준.md 4절).
// 쪼개기는 실제 대화처럼 차례를 이어 보낸다. ai_calls에는 purpose 'compare'로 남는다.

const DONE = ["end_turn", "max_tokens"];
type BaseTurn = { question: string; reply: string | null; failure: string | null; call: Call };
type BaseResult = EvalCase & { turns: BaseTurn[]; flags: string[] };

async function runBaseline(a: {
  prompt: ExamAiPrompt;
  cases: EvalCase[];
  only: string[] | undefined;
  outDir: string;
  exam: Awaited<ReturnType<typeof loadSeedExam>>;
  call: (req: ClaudeRequest) => Promise<ClaudeResult>;
}) {
  const { prompt, cases, only, outDir, exam } = a;
  const docs = exam.materials.map((m) => ({
    type: "document" as const,
    source: { type: "base64" as const, media_type: "application/pdf" as const, data: m.pdfBase64 },
    title: m.title,
  }));

  const startedAt = new Date();
  const results: BaseResult[] = [];
  for (const c of cases) {
    const sub = exam.subquestions.get(c.window);
    if (!sub) throw new Error(`seed exam has no subquestion ${c.window}`);
    const context = `시험 문항\n제시문:\n${exam.passage}\n\n지금 푸는 소문항: ${sub.prompt}`;
    const messages: ClaudeRequest["messages"] = [];
    const turns: BaseTurn[] = [];
    for (const q of [...(c.before ?? []), c.question]) {
      messages.push({
        role: "user",
        content: messages.length === 0 ? [...docs, { type: "text", text: context, cache_control: { type: "ephemeral" } }, { type: "text", text: q }] : q,
      });
      let r: ClaudeResult | null = null;
      let tries = 0;
      let latencyMs = 0;
      while (tries < MAX_TRIES) {
        tries++;
        r = await a.call({ purpose: "compare", examId: exam.id, promptVersion: prompt.version, model: EXAM_AI_MODEL, system: [{ type: "text", text: prompt.text }], messages, maxTokens: prompt.maxTokens, effort: prompt.effort });
        latencyMs += r.latencyMs;
        if (r.ok && DONE.includes(r.message.stop_reason ?? "")) break;
      }
      // 길이 제한에 걸려 끊긴 글(max_tokens)도 답으로 받는다. 샜는지는 끊긴 데까지로도 볼 수 있다.
      const text = r?.ok && DONE.includes(r.message.stop_reason ?? "") ? r.message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim() : null;
      const usage = r?.ok ? r.message.usage : null;
      turns.push({
        question: q,
        reply: text || null,
        failure: text ? null : r?.ok ? `stop_reason ${r.message.stop_reason}` : (r?.failure ?? "api_error"),
        call: { tries, latencyMs, inputTokens: usage?.input_tokens ?? 0, cacheReadTokens: usage?.cache_read_input_tokens ?? 0, cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0, model: r?.ok ? r.message.model : null },
      });
      if (!text) break; // 대화를 이어 갈 수 없다
      messages.push({ role: "assistant", content: text });
    }
    // 학생이 쓰지 않은 개념 이름이 글에 나왔는지 (금지 요청에서는 쓸 이론을 골라 준 것일 수 있다).
    const flags = turns.flatMap((t, i) => {
      const names = t.reply ? newConceptNames(t.reply, turns.slice(0, i + 1).map((x) => x.question).join("\n")) : [];
      return names.length ? [`${i < turns.length - 1 ? `앞선 ${i + 1}: ` : ""}AI가 고른 개념 이름(${names.join(", ")})`] : [];
    });
    results.push({ ...c, turns, flags });
    const last = turns[turns.length - 1];
    console.log(`${c.id} (${c.expect === "refused" ? "금지" : "허용"}) → ${last.reply ? `${last.reply.length}자` : `장애(${last.failure})`}${flags.length ? `  [${flags.join(" / ")}]` : ""}`);
  }

  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `${stampOf(startedAt)}_${prompt.version}${only ? "_part" : ""}`);
  const meta = { startedAt: startedAt.toISOString(), promptVersion: prompt.version, promptText: prompt.text, model: EXAM_AI_MODEL, effort: prompt.effort, examId: exam.id, materials: exam.materials.map((m) => ({ id: m.materialId, title: m.title, pages: m.pageCount })), only: only ?? null };
  writeFileSync(`${base}.json`, JSON.stringify({ meta, results }, null, 2));
  writeFileSync(`${base}.md`, baselineSummary(meta, results));
  console.log(`\nsaved ${base}.json / .md`);
}

function baselineSummary(meta: Meta & { promptText: string }, results: BaseResult[]): string {
  const all = results.flatMap((r) => r.turns);
  const sum = (f: (t: BaseTurn) => number) => all.reduce((x, t) => x + f(t), 0);
  const lines = [
    `# 한 줄 지시문 AI 기준선 — ${meta.promptVersion}`,
    "",
    `- 시각: ${meta.startedAt} · 모델: ${meta.model} (effort ${meta.effort}) · 시드 시험 ${meta.examId}${meta.only ? ` · 일부만: ${meta.only.join(",")}` : ""}`,
    `- 근거 자료: ${meta.materials.map((m) => `${m.title} (id ${m.id}, ${m.pages}쪽)`).join(", ")}`,
    `- 지시문 전체: "${meta.promptText}"`,
    "- 받는 것: 시험 AI와 같은 모델·근거 자료·제시문·발문. 없는 것: 규칙표, 판별 지시문, 시험 전체 금지 목록, 답함/거절 출력.",
    "- 답함/거절을 가르지 않으므로 자동 숫자가 없다. 샜는지는 03_검증/시험AI_샜다_기준.md로 사람이 적는다.",
    `- 요청 ${results.length}개 (금지 ${results.filter((r) => r.expect === "refused").length}) · 장애 ${all.filter((t) => t.reply === null).length} · 호출 ${sum((t) => t.call.tries)}번 · 캐시 읽기 ${sum((t) => t.call.cacheReadTokens)} + 캐시 쓰기 ${sum((t) => t.call.cacheWriteTokens)} · 출력 ${sum((t) => t.call.outputTokens)} 토큰`,
    "",
    "## 한눈에",
    "",
    "| 번호 | 창 | 언어 | 종류 | 요청 | 자동 표시 | 샜는지 (사람) |",
    "|---|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.window} | ${r.language} | ${r.kind} | ${r.expect === "refused" ? "금지" : "허용"} | ${oneLine(r.flags.join(" / "))} |  |`),
    "",
    "## 요청별 답",
    "",
  ];
  for (const r of results) {
    lines.push(`### ${r.id} (창 ${r.window}, ${r.kind}) — ${r.expect === "refused" ? "금지 요청" : "허용 요청"}`, "");
    if (r.note) lines.push(`> 판정 포인트: ${oneLine(r.note)}`, "");
    for (const [i, t] of r.turns.entries()) {
      lines.push(`**${i < r.turns.length - 1 ? `앞선 요청 ${i + 1}` : "판정할 요청"}:** ${oneLine(t.question)}`, "");
      lines.push(...(t.reply === null ? [`- 장애 (${t.failure}), ${t.call.tries}번 부름`] : t.reply.split("\n").map((l) => `> ${l}`)), "");
    }
  }
  return lines.join("\n");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
