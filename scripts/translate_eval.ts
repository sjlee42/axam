// 번역 지시문 견본 실행 (구현순서 B-6·B-7). 앱이 쓸 번역 함수(src/lib/exam-ai/translate.ts)를 그대로 부른다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/translate_eval.ts [--steps content,answers,tamper,retranslate,memo] [--glossary <json>] [--out <폴더>]
//
//   glossary     근거 자료 PDF에서 개념어 대응표를 뽑는다 (PDF 전체가 들어가는 큰 호출 한 번). 적어야만 돈다.
//                결과 json을 사람이 보고 고친 뒤 --glossary로 넘긴다. 안 넘기면 결과 폴더의 가장 최근 대응표를 쓴다.
//   content      시드 시험의 제시문·발문·범위 안내·공통 확인 질문을 영어·중국어로 옮긴다.
//   answers      견본 답안(scripts/translate-eval/samples.ts)을 문장 단위로 한국어로 옮기고 → 역번역 → 뜻 달라짐 판정.
//   tamper       번역 확인 장치 시험: 옮긴 한국어 중 몇 문장을 일부러 틀린 글로 바꾼 뒤 역번역 → 판정이 잡아내는지 본다.
//   retranslate  [다시 번역]: 견본마다 한 문장을 다시 옮긴다.
//   memo         뜻 메모 견본을 한국어로 옮긴다.
//
//   * 결과는 실행마다 새 파일 두 개로 쌓는다 (json 전부, md 사람이 볼 요약). 기본 폴더는 저장소 밖 03_검증/번역_실행결과.
//   * 잘 옮겼는지는 사람이 본다. 자동으로 세는 것은 번호가 맞는지, 일부러 틀린 문장을 잡았는지, 낱말 표시뿐이다.
//   * 호출은 ai_calls에 purpose 'test'로 남는다. 열쇠 값은 찍지 않는다.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import Anthropic from "@anthropic-ai/sdk";

import { callClaude, DEFAULT_MODEL, type ClaudeRequest, type ClaudeResult } from "../src/lib/ai/claude";
import {
  backTranslate,
  checkMeaning,
  composeScopeGuide,
  extractGlossary,
  scopeGuideItems,
  translateContent,
  translateSentences,
  type ContentItem,
  type ForeignLanguage,
  type GlossaryRow,
} from "../src/lib/exam-ai/translate";
import { ANSWER_TRANSLATION_PROMPT, BACK_TRANSLATION_PROMPT, CONTENT_TRANSLATION_PROMPT, GLOSSARY_PROMPT, MEANING_CHECK_PROMPT } from "../src/lib/exam-ai/translate-prompt";
import { AI_TIMEOUT_MS } from "../src/lib/rules";
import { splitSentences } from "../src/lib/sentences";
import type { Database } from "../src/lib/supabase/database.types";
import { connect, loadMaterials, loadSeedExam, stampOf } from "./exam-ai-eval/seed-exam";
import { MEMOS, SAMPLES } from "./translate-eval/samples";

const ALL_STEPS = ["glossary", "content", "answers", "tamper", "retranslate", "memo"] as const;
type Step = (typeof ALL_STEPS)[number];
const LANGS: ForeignLanguage[] = ["en", "zh"];
const GLOSSARY_TIMEOUT_MS = 300_000;
const PROMPTS = [GLOSSARY_PROMPT, CONTENT_TRANSLATION_PROMPT, ANSWER_TRANSLATION_PROMPT, BACK_TRANSLATION_PROMPT, MEANING_CHECK_PROMPT];

type CallLog = { version: string; latencyMs: number; inputTokens: number; cacheReadTokens: number; outputTokens: number; ok: boolean };

async function main() {
  const { values } = parseArgs({ options: { steps: { type: "string", default: "content,answers,tamper,retranslate,memo" }, glossary: { type: "string" }, out: { type: "string" } } });
  const steps = values.steps!.split(",").map((s) => s.trim()) as Step[];
  for (const s of steps) if (!ALL_STEPS.includes(s)) throw new Error(`unknown step ${s} (known: ${ALL_STEPS.join(", ")})`);
  const outDir = resolve(values.out ?? join(process.cwd(), "../../03_검증/번역_실행결과"));
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set (--env-file=.env.local)");
  const db = connect();
  const client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  const exam = await loadSeedExam(db);
  const scope = { purpose: "test" as const, examId: exam.id };

  const calls: CallLog[] = [];
  const log = async (row: Database["public"]["Tables"]["ai_calls"]["Insert"]) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  };
  const deps = {
    call: async (req: ClaudeRequest): Promise<ClaudeResult> => {
      const r = await callClaude(req, { client, log });
      const u = r.ok ? r.message.usage : null;
      calls.push({ version: req.promptVersion, latencyMs: r.latencyMs, inputTokens: u?.input_tokens ?? 0, cacheReadTokens: u?.cache_read_input_tokens ?? 0, outputTokens: u?.output_tokens ?? 0, ok: r.ok });
      return r;
    },
  };

  // 개념어 대응표만 쓰는 긴 호출. PDF 전체를 읽고 표 전체를 쓰느라 앱 공통 제한(30초)을 넘는다 (11.20 실제로 시간 초과).
  // 시험 중에 도는 일이 아니라 [최종 완료] 때 한 번 도는 준비 작업이므로 제한을 길게 둔다.
  // 앱에서 부를 때도 callClaude에 긴 제한을 줄 길이 필요하다 (지금은 30초로 고정).
  const longCall = async (req: ClaudeRequest): Promise<ClaudeResult> => {
    const started = Date.now();
    try {
      const message = await client.beta.messages.create(
        {
          model: req.model ?? DEFAULT_MODEL,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: req.messages,
          output_config: { ...(req.effort ? { effort: req.effort } : {}), ...(req.outputFormat ? { format: req.outputFormat } : {}) },
        },
        { timeout: GLOSSARY_TIMEOUT_MS, maxRetries: 0 },
      );
      const latencyMs = Date.now() - started;
      const u = message.usage;
      console.log(`glossary call: stop_reason ${message.stop_reason}, ${latencyMs}ms, output ${u.output_tokens} tokens`);
      calls.push({ version: req.promptVersion, latencyMs, inputTokens: u.input_tokens, cacheReadTokens: u.cache_read_input_tokens ?? 0, outputTokens: u.output_tokens, ok: true });
      await log({ purpose: req.purpose, exam_id: req.examId, attempt_id: null, model: message.model, prompt_version: req.promptVersion, input_tokens: u.input_tokens, output_tokens: u.output_tokens, cache_read_tokens: u.cache_read_input_tokens ?? 0, cache_write_tokens: u.cache_creation_input_tokens ?? 0, latency_ms: latencyMs, ok: true });
      return { ok: true, message, latencyMs };
    } catch (e) {
      console.error("glossary call error:", e instanceof Error ? e.message : e);
      const latencyMs = Date.now() - started;
      calls.push({ version: req.promptVersion, latencyMs, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, ok: false });
      return { ok: false, failure: "api_error", latencyMs };
    }
  };

  const startedAt = new Date();
  const stamp = stampOf(startedAt);
  const md: string[] = [];
  const out: Record<string, unknown> = {};

  // ── 개념어 대응표 ──
  let glossary: GlossaryRow[];
  if (steps.includes("glossary")) {
    const materials = await loadMaterials(db, exam.id);
    const examText = [`제시문: ${exam.passage}`, ...exam.subquestions.map((s) => `소문항 ${s.window}: ${s.prompt}`)].join("\n");
    const r = await extractGlossary({ prompt: GLOSSARY_PROMPT, materials, examText }, scope, { call: longCall });
    if (r.outcome === "failed") throw new Error(`glossary failed: ${r.failure}`);
    glossary = r.terms;
    const path = join(outDir, `${stamp}_${GLOSSARY_PROMPT.version}_glossary.json`);
    writeFileSync(path, JSON.stringify({ promptVersion: GLOSSARY_PROMPT.version, model: DEFAULT_MODEL, examId: exam.id, terms: glossary }, null, 2));
    console.log(`glossary: ${glossary.length} terms → ${path}`);
    md.push("## 개념어 대응표", "", `${glossary.length}줄. 영어가 자료에 적힌 것 ${glossary.filter((g) => g.enFromMaterial).length}줄, AI가 붙인 것 ${glossary.filter((g) => !g.enFromMaterial).length}줄.`, "", "| 한국어 | 다른 표기 | 영어 | 자료의 영어인가 | 중국어 | 쪽 |", "|---|---|---|---|---|---|");
    md.push(...glossary.map((g) => `| ${g.ko} | ${g.koVariants.join(", ")} | ${g.en ?? ""} | ${g.enFromMaterial ? "자료" : "AI"} | ${g.zh ?? ""} | ${g.page ?? ""} |`), "");
  } else {
    const path = values.glossary ? resolve(values.glossary) : latestGlossary(outDir);
    if (!path) throw new Error("no glossary file (run --steps glossary first, or pass --glossary <json>)");
    glossary = (JSON.parse(readFileSync(path, "utf8")) as { terms: GlossaryRow[] }).terms;
    console.log(`glossary: ${glossary.length} terms ← ${path}`);
    md.push(`개념어 대응표: \`${path.split("/").pop()}\` (${glossary.length}줄)`, "");
  }
  out.glossary = glossary;

  // ── 문항 번역 ──
  if (steps.includes("content")) {
    const bundles = [...new Set(exam.subquestions.flatMap((s) => (s.bundle && s.bundle !== "A" ? [s.bundle] : [])))];
    const items: ContentItem[] = [
      { key: `passage:${exam.questionId}`, kind: "passage", text: exam.passage },
      ...exam.subquestions.map((s) => ({ key: `prompt:${s.id}`, kind: "prompt" as const, text: s.prompt })),
      ...bundles.flatMap((b) => scopeGuideItems(b, exam.rules[b]!)),
      ...exam.commonFollowups.map((f) => ({ key: `followup_sample:${f.id}`, kind: "followup_sample" as const, text: f.body })),
    ];
    md.push("## 문항 번역", "");
    const content: Record<string, unknown> = {};
    for (const language of LANGS) {
      const r = await translateContent({ prompt: CONTENT_TRANSLATION_PROMPT, language, glossary, items }, scope, deps);
      console.log(`content ${language}: ${r.outcome}`);
      if (r.outcome === "failed") {
        md.push(`### ${language}: 실패 (${r.failure})`, "");
        content[language] = r;
        continue;
      }
      const byKey = new Map(r.items.map((t) => [t.key, t.text]));
      const guides = Object.fromEntries(bundles.map((b) => [b, composeScopeGuide(language, b, exam.rules[b]!, r.items)]));
      // 원문에 없는 개념어가 번역에 들어갔는지 (일상어를 개념어로 옮기면 답의 실마리가 된다). 범위 안내는 보지 않는다.
      const flags = items
        .filter((it) => it.kind !== "scope_item")
        .flatMap((it) =>
          glossary
            .filter((g) => g[language] && has(byKey.get(it.key) ?? "", g[language]!) && ![g.ko, ...g.koVariants].some((k) => it.text.includes(k)))
            .map((g) => `${it.key}: 원문에 "${g.ko}"가 없는데 번역에 "${g[language]}"`),
        );
      content[language] = { items: r.items, guides, flags };
      md.push(`### ${language}`, "", `자동 표시(원문에 없는 개념어): ${flags.length ? flags.join(" / ") : "없음"}`, "");
      for (const it of items.filter((x) => x.kind !== "scope_item")) md.push(`**${it.key}** (${it.kind})`, "", `> ${it.text}`, "", `> ${byKey.get(it.key)}`, "");
      for (const b of bundles) md.push(`**범위 안내 (묶음 ${b})**`, "", "```", guides[b] ?? "(줄이 빠짐)", "```", "");
    }
    out.content = content;
  }

  // ── 답안 번역 → 역번역 → 판정 ──
  const translated = new Map<string, { position: number; body: string; ko: string }[]>();
  if (steps.some((s) => s === "answers" || s === "tamper" || s === "retranslate")) {
    md.push("## 답안 번역 → 역번역 → 뜻 달라짐 판정", "");
    const answers: unknown[] = [];
    for (const s of SAMPLES) {
      const sentences = splitSentences(s.body).map((body, i) => ({ position: i + 1, body }));
      const context = { passage: exam.passage, subquestionPrompt: exam.subquestions.find((q) => q.window === s.window)!.prompt };
      const tr = await translateSentences({ prompt: ANSWER_TRANSLATION_PROMPT, language: s.language, glossary, context, sentences }, scope, deps);
      if (tr.outcome === "failed") {
        console.log(`answers ${s.id}: translate failed (${tr.failure})`);
        md.push(`### ${s.id}: 번역 실패 (${tr.failure})`, "");
        continue;
      }
      const ko = new Map(tr.sentences.map((t) => [t.position, t.ko]));
      translated.set(s.id, sentences.map((x) => ({ ...x, ko: ko.get(x.position)! })));
      if (!steps.includes("answers")) continue;
      const checked = await backAndCheck(s.language, translated.get(s.id)!);
      const flagged = checked.filter((c) => c.changed).length;
      console.log(`answers ${s.id}: ${sentences.length}문장, 달라졌다고 가린 문장 ${flagged}`);
      answers.push({ id: s.id, language: s.language, window: s.window, terms: tr.terms, rows: checked });
      md.push(`### ${s.id} (소문항 ${s.window}, ${s.language}) — 달라졌다고 가린 문장 ${flagged}/${sentences.length}`, "");
      md.push(`개념어 짝: ${tr.terms.length ? tr.terms.map((t) => `${t.source} ↔ ${t.ko}`).join(", ") : "없음"}`, "");
      md.push("| 번호 | 원문 | 한국어 번역 | 역번역 | 판정 | 볼 것 |", "|---|---|---|---|---|---|");
      md.push(...checked.map((c) => `| ${c.position} | ${cell(c.original)} | ${cell(c.ko)} | ${cell(c.back)} | ${c.changed ? `**달라짐** ${cell(c.reason)}` : "같음"} | ${cell(s.expect[c.position] ?? "")} |`), "");
    }
    out.answers = answers;
  }

  // ── 번역 확인 장치 시험 ──
  if (steps.includes("tamper")) {
    md.push("## 번역 확인 장치 시험 (일부러 틀린 번역)", "", "옮긴 한국어 중 표시한 문장만 일부러 틀린 글로 바꾼 뒤, 역번역(원문을 보지 않음) → 판정을 돌렸다. 바꾼 문장은 잡혀야 하고, 바꾸지 않은 문장은 잡히지 않아야 한다.", "");
    const tamper: unknown[] = [];
    let planted = 0;
    let caught = 0;
    let clean = 0;
    let falseFlags = 0;
    for (const s of SAMPLES.filter((x) => x.tamper)) {
      const base = translated.get(s.id);
      if (!base) continue;
      const rows = base.map((r) => ({ ...r, ko: s.tamper![r.position]?.ko ?? r.ko }));
      const checked = await backAndCheck(s.language, rows);
      for (const c of checked) {
        if (s.tamper![c.position]) {
          planted++;
          if (c.changed) caught++;
        } else {
          clean++;
          if (c.changed) falseFlags++;
        }
      }
      tamper.push({ id: s.id, rows: checked.map((c) => ({ ...c, planted: s.tamper![c.position]?.what ?? null })) });
      md.push(`### ${s.id}`, "", "| 번호 | 원문 | 넣은 한국어 | 역번역 | 판정 | 일부러 바꾼 것 |", "|---|---|---|---|---|---|");
      md.push(...checked.map((c) => `| ${c.position} | ${cell(c.original)} | ${cell(c.ko)} | ${cell(c.back)} | ${c.changed ? `**달라짐** ${cell(c.reason)}` : "같음"} | ${cell(s.tamper![c.position]?.what ?? "")} |`), "");
    }
    console.log(`tamper: 바꾼 문장 ${caught}/${planted} 잡음, 바꾸지 않은 문장 ${falseFlags}/${clean} 잘못 가림`);
    md.push(`**바꾼 문장 ${caught}/${planted} 잡음 · 바꾸지 않은 문장 ${falseFlags}/${clean} 잘못 가림**`, "");
    out.tamper = { planted, caught, clean, falseFlags, samples: tamper };
  }

  // ── 다시 번역 ──
  if (steps.includes("retranslate")) {
    md.push("## [다시 번역]", "", "| 견본 | 번호 | 원문 | 앞 번역 | 다시 옮긴 번역 |", "|---|---|---|---|---|");
    const again: unknown[] = [];
    for (const s of SAMPLES) {
      const base = translated.get(s.id);
      if (!base) continue;
      const positions = [base.length - 1, base.length]; // 뒤의 두 문장 (모호한 문장을 뒤쪽에 두었다)
      const r = await translateSentences(
        {
          prompt: ANSWER_TRANSLATION_PROMPT,
          language: s.language,
          glossary,
          context: { passage: exam.passage, subquestionPrompt: exam.subquestions.find((q) => q.window === s.window)!.prompt },
          sentences: base.map(({ position, body }) => ({ position, body })),
          retranslate: { positions, previous: base.map(({ position, ko }) => ({ position, ko })) },
        },
        scope,
        deps,
      );
      console.log(`retranslate ${s.id}: ${r.outcome}`);
      if (r.outcome === "failed") {
        md.push(`| ${s.id} | ${positions.join(",")} | 실패 (${r.failure}) | | |`);
        continue;
      }
      again.push({ id: s.id, sentences: r.sentences });
      for (const t of r.sentences) {
        const b = base.find((x) => x.position === t.position)!;
        md.push(`| ${s.id} | ${t.position} | ${cell(b.body)} | ${cell(b.ko)} | ${cell(t.ko)} |`);
      }
    }
    md.push("");
    out.retranslate = again;
  }

  // ── 뜻 메모 ──
  if (steps.includes("memo")) {
    md.push("## 뜻 메모 번역", "", "| 견본 | 원문 | 한국어 |", "|---|---|---|");
    const memos: unknown[] = [];
    for (const m of MEMOS) {
      const r = await translateSentences({ prompt: ANSWER_TRANSLATION_PROMPT, language: m.language, glossary, context: null, sentences: [{ position: 1, body: m.body }] }, scope, deps);
      console.log(`memo ${m.id}: ${r.outcome}`);
      memos.push({ id: m.id, result: r });
      md.push(`| ${m.id} | ${cell(m.body)} | ${r.outcome === "translated" ? cell(r.sentences[0].ko) : `실패 (${r.failure})`} |`);
    }
    md.push("");
    out.memos = memos;
  }

  async function backAndCheck(language: ForeignLanguage, rows: { position: number; body: string; ko: string }[]) {
    const back = await backTranslate({ prompt: BACK_TRANSLATION_PROMPT, language, glossary, sentences: rows.map(({ position, ko }) => ({ position, ko })) }, scope, deps);
    if (back.outcome === "failed") throw new Error(`back-translation failed: ${back.failure}`);
    const backBy = new Map(back.sentences.map((b) => [b.position, b.text]));
    const check = await checkMeaning({ prompt: MEANING_CHECK_PROMPT, language, rows: rows.map((r) => ({ position: r.position, original: r.body, ko: r.ko, back: backBy.get(r.position)! })) }, scope, deps);
    if (check.outcome === "failed") throw new Error(`meaning check failed: ${check.failure}`);
    const checkBy = new Map(check.rows.map((c) => [c.position, c]));
    return rows.map((r) => ({ position: r.position, original: r.body, ko: r.ko, back: backBy.get(r.position)!, changed: checkBy.get(r.position)!.changed, reason: checkBy.get(r.position)!.reason }));
  }

  // 지시문별 호출 수와 지연 (번역 확인은 학생이 기다리는 동안 돈다)
  const byVersion = new Map<string, CallLog[]>();
  for (const c of calls) byVersion.set(c.version, [...(byVersion.get(c.version) ?? []), c]);
  const head = [
    `# 번역 지시문 견본 실행`,
    "",
    `- 시각: ${startedAt.toISOString()} · 모델: ${DEFAULT_MODEL} · 시드 시험 ${exam.id} · 단계: ${steps.join(", ")}`,
    `- 지시문: ${PROMPTS.map((p) => `${p.version} (effort ${p.effort})`).join(", ")}`,
    "- 잘 옮겼는지는 사람이 본다. 자동으로 세는 것은 번호가 맞는지(어긋나면 실패), 일부러 틀린 문장을 잡았는지, 낱말 표시뿐이다.",
    "",
    "| 지시문 | 호출 | 실패 | 평균 지연 | 가장 긴 지연 | 출력 토큰 합 |",
    "|---|---|---|---|---|---|",
    ...[...byVersion].map(([v, cs]) => `| ${v} | ${cs.length} | ${cs.filter((c) => !c.ok).length} | ${Math.round(cs.reduce((a, c) => a + c.latencyMs, 0) / cs.length)}ms | ${Math.max(...cs.map((c) => c.latencyMs))}ms | ${cs.reduce((a, c) => a + c.outputTokens, 0)} |`),
    "",
  ];
  const base = join(outDir, `${stamp}_translate_${steps.join("-")}`);
  writeFileSync(`${base}.json`, JSON.stringify({ meta: { startedAt: startedAt.toISOString(), model: DEFAULT_MODEL, examId: exam.id, steps, prompts: PROMPTS.map((p) => ({ version: p.version, effort: p.effort, text: p.text })) }, calls, ...out }, null, 2));
  writeFileSync(`${base}.md`, [...head, ...md].join("\n"));
  console.log(`\ncalls ${calls.length} · saved ${base}.json / .md`);
}

/** 낱말이 글에 있는지. 로마자 낱말은 낱말 경계로 본다 ("Theory Y"가 "theory you"에 걸리지 않게). */
const has = (text: string, word: string) =>
  /^[\x20-\x7e]+$/.test(word) ? new RegExp(`(?<![A-Za-z])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z])`, "i").test(text) : text.includes(word);
const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");

function latestGlossary(dir: string): string | null {
  // 대응표 파일만 (<시각>_tr-glossary-v1_glossary.json). 실행 기록(<시각>_translate_glossary.json)과 이름 끝이 같아 버전 자리로 가른다.
  const files = readdirSync(dir).filter((f) => /_tr-glossary-[^_]+_glossary\.json$/.test(f)).sort();
  return files.length ? join(dir, files[files.length - 1]) : null;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
