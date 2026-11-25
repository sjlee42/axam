// 확인 답 일치 판정 함수. 지시문은 verdict-prompt.ts.
// 앱(교수 답안지 준비)과 scripts/after_exam.ts가 이 함수를 그대로 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 언제 부르나: 확인 질문이 끝난 뒤, 확인 질문 하나에 한 번 (followup_questions 한 줄 → followup_verdicts 한 줄).
//   * 인용 문장은 번호로 넘긴다 (followup_questions가 가리키는 sentences.position). 공통 질문이면 null.
//   * 답변이 비어 있으면 Claude를 부르지 않고 "답 없음"을 돌려준다.
//   * 판정은 교수 참고다. 점수가 아니고, 학생 화면에는 나가지 않는다.
//   * 다시 돌리면 판정이 달라질 수 있다. 앱은 줄을 쌓고 가장 최근 줄을 쓴다.

import type { AiCallScope, AiFailure } from "../ai/claude";
import type { ExamLanguage, FollowupKind } from "../db-enums";
import { callStructured, guardTags, LANGUAGE_NAME, type CallFn } from "./common";
import type { ExamAiPrompt } from "./prompt";

/** followup_verdicts.verdict (DB check와 같은 목록): 맞음, 일부 맞음, 안 맞음, 답 없음. */
export const VERDICTS = ["match", "partial", "mismatch", "no_answer"] as const;
export type Verdict = (typeof VERDICTS)[number];

export type VerdictInput = {
  /** 지시문 (verdict-prompt.ts). 버전이 ai_calls에 남는다. */
  prompt: ExamAiPrompt;
  kind: FollowupKind;
  /** 학생의 응시 언어 (답안과 답변의 언어). 이유는 언제나 한국어로 받는다. */
  language: ExamLanguage;
  passage: string;
  subquestionPrompt: string;
  /** 제출한 답안의 문장 전부 (position은 sentences.position 그대로). 인용 문장의 앞뒤를 읽으려고 넘긴다. */
  sentences: { position: number; body: string }[];
  /** 확인 질문이 인용한 문장 번호. 공통 질문(인용 없음)이면 null. */
  quotePosition: number | null;
  /** 확인 질문 글 (학생이 본 그대로). */
  question: string;
  /** 확인 답변 글 (학생이 쓴 그대로). */
  reply: string;
};

export type VerdictResult =
  /** reason은 교수 화면에 보이는 한국어 한 줄이다. */
  | { outcome: "judged"; verdict: Verdict; reason: string }
  | { outcome: "failed"; failure: AiFailure };

export type VerdictDeps = { call: CallFn };

/** 답변이 비어 있을 때의 이유 한 줄 (Claude를 부르지 않는다). */
export const EMPTY_REPLY_REASON = "확인 답변이 비어 있다.";

const SCHEMA = {
  type: "object",
  properties: { verdict: { type: "string", enum: VERDICTS }, reason: { type: "string" } },
  required: ["verdict", "reason"],
  additionalProperties: false,
};

export async function judgeFollowupAnswer(input: VerdictInput, scope: AiCallScope, deps: VerdictDeps): Promise<VerdictResult> {
  if (input.reply.trim() === "") return { outcome: "judged", verdict: "no_answer", reason: EMPTY_REPLY_REASON };
  // 답안에 없는 번호를 인용했다고 넘기면 판정할 대상이 없다 (앱의 잘못된 입력)
  if (input.quotePosition !== null && !input.sentences.some((s) => s.position === input.quotePosition)) return { outcome: "failed", failure: "api_error" };

  const result = await callStructured(deps.call, scope, {
    prompt: input.prompt,
    content: [{ type: "text", text: buildText(input) }],
    schema: SCHEMA,
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  return parseOutput(result.value) ?? { outcome: "failed", failure: "api_error" };
}

function buildText(input: VerdictInput): string {
  return [
    "<문항>",
    `제시문:\n${input.passage}`,
    `발문: ${input.subquestionPrompt}`,
    `학생 응시 언어: ${LANGUAGE_NAME[input.language]}`,
    "</문항>",
    "",
    "<답안_문장>",
    ...input.sentences.map((s) => `[${s.position}] ${guard(s.body)}`),
    "</답안_문장>",
    "",
    `<인용_문장_번호>${input.quotePosition ?? "없음"}</인용_문장_번호>`,
    "",
    `<확인_질문 유형="${input.kind}">`,
    guard(input.question),
    "</확인_질문>",
    "",
    "<확인_답변>",
    guard(input.reply),
    "</확인_답변>",
  ].join("\n");
}

/** 학생 글이 감싸는 표시. buildText가 쓰는 표시 전부다. */
const TAGS = ["문항", "답안_문장", "인용_문장_번호", "확인_질문", "확인_답변"] as const;

/** 학생 글이 감싸는 표시를 흉내 내 빠져나가지 못하게 한다. */
const guard = (text: string) => guardTags(text, TAGS);

function parseOutput(o: Record<string, unknown>): VerdictResult | null {
  if (typeof o.verdict !== "string" || !(VERDICTS as readonly string[]).includes(o.verdict) || typeof o.reason !== "string") return null;
  // 이유는 한 줄이다. 줄바꿈이 오면 한 줄로 잇는다
  const reason = o.reason.replace(/\s*\n\s*/g, " ").trim();
  if (!reason) return null;
  return { outcome: "judged", verdict: o.verdict as Verdict, reason };
}

/** 학생 목록의 "확인 답 일치: 맞음 n · 일부 맞음 n · 안 맞음 n · 답 없음 n". 백분율은 내지 않는다. */
export function tallyVerdicts(verdicts: readonly Verdict[]): Record<Verdict, number> {
  const out: Record<Verdict, number> = { match: 0, partial: 0, mismatch: 0, no_answer: 0 };
  for (const v of verdicts) out[v]++;
  return out;
}

// ── 시험 전체 3회 판정 (11.25) ─────────────────────────────────────────────────
// 응시 하나에 한 번 (followup_rounds 3줄 → followup_attempt_verdicts 한 줄). 지시문은 verdict-prompt.ts VERDICT_ROUNDS_PROMPT_V2.
//   * 소문항은 교수 화면과 같은 이름("문항 1 · 소문항 2")으로 보낸다. 답안 문장 번호([7])는 Claude가 인용 위치를 맞추는 데만 쓰고,
//     교수 화면에는 없으므로 이유(reason)에 "답안 7번"·"문장 7"처럼 남으면 실패로 돌려 다시 판정한다.
//   * 모든 회차의 답이 비어 있으면 Claude를 부르지 않고 "답 없음"을 돌려준다 (어긋난 회차는 비어 있는 회차 전부).
//   * 어긋난 회차는 넘긴 회차 번호 안에서만 받는다. match·no_answer에는 붙이지 않는다.

export type RoundsVerdictInput = {
  prompt: ExamAiPrompt;
  language: ExamLanguage;
  /** 소문항마다 제시문·발문과 제출한 답안 문장. no는 시험 전체에서 이어 붙인 번호(1부터), position은 문항 안의 소문항 순서(화면 이름). */
  subquestions: { no: number; questionPosition: number; position: number; passage: string; prompt: string; sentences: { no: number; body: string }[] }[];
  /** 회차 (오래된 것부터). quoteNo는 인용 문장 번호, 공통 질문이면 null. */
  rounds: { round: number; subquestionNo: number; quoteNo: number | null; kind: FollowupKind; question: string; reply: string }[];
};

export type RoundsVerdictResult =
  | { outcome: "judged"; verdict: Verdict; reason: string; mismatchRounds: number[] }
  | { outcome: "failed"; failure: AiFailure };

/** 모든 회차의 답이 비어 있을 때의 이유 한 줄 (Claude를 부르지 않는다). */
export const EMPTY_ROUNDS_REASON = "모든 회차의 확인 답변이 비어 있다.";

const ROUNDS_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: VERDICTS },
    reason: { type: "string" },
    mismatch_rounds: { type: "array", items: { type: "integer" } },
  },
  required: ["verdict", "reason", "mismatch_rounds"],
  additionalProperties: false,
};

export async function judgeFollowupRounds(input: RoundsVerdictInput, scope: AiCallScope, deps: VerdictDeps): Promise<RoundsVerdictResult> {
  if (input.rounds.length === 0) return { outcome: "failed", failure: "api_error" };
  if (input.rounds.every((r) => r.reply.trim() === "")) {
    return { outcome: "judged", verdict: "no_answer", reason: EMPTY_ROUNDS_REASON, mismatchRounds: [] };
  }
  const sentenceNos = new Set(input.subquestions.flatMap((s) => s.sentences.map((x) => x.no)));
  if (input.rounds.some((r) => r.quoteNo !== null && !sentenceNos.has(r.quoteNo))) return { outcome: "failed", failure: "api_error" };

  const result = await callStructured(deps.call, scope, {
    prompt: input.prompt,
    content: [{ type: "text", text: buildRoundsText(input) }],
    schema: ROUNDS_SCHEMA,
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  return parseRoundsOutput(result.value, input) ?? { outcome: "failed", failure: "api_error" };
}

/** 교수 화면의 소문항 이름. */
const subName = (s: { questionPosition: number; position: number }) => `문항 ${s.questionPosition} · 소문항 ${s.position}`;

/** 이유에 남으면 안 되는 답안 문장 번호 꼴: "답안 7번", "문장 7", "7번 문장", "[7]". "문항 1 · 소문항 2", "2회차"는 걸리지 않는다. */
const SENTENCE_NO = /답안\s*\d+\s*번|문장\s*(번호\s*)?\[?\d|\d+\s*번(째)?\s*문장|\[\d+\]/;
export const hasSentenceNo = (reason: string) => SENTENCE_NO.test(reason);

function buildRoundsText(input: RoundsVerdictInput): string {
  const out: string[] = ["<문항>", `학생 응시 언어: ${LANGUAGE_NAME[input.language]}`];
  const nameOf = new Map(input.subquestions.map((s) => [s.no, subName(s)]));
  const seen = new Set<number>();
  for (const s of input.subquestions) {
    if (!seen.has(s.questionPosition)) {
      seen.add(s.questionPosition);
      out.push(`[문항 ${s.questionPosition}] 제시문:\n${s.passage}`);
    }
    out.push(`[${subName(s)}] 발문: ${s.prompt}`);
  }
  out.push("</문항>", "", "<답안_문장>");
  for (const s of input.subquestions) {
    out.push(`[${subName(s)}]`);
    if (s.sentences.length === 0) out.push("(빈 답안)");
    for (const x of s.sentences) out.push(`[${x.no}] ${roundsGuard(x.body)}`);
  }
  out.push("</답안_문장>", "", "<확인_문답>");
  for (const r of input.rounds) {
    out.push(
      `회차 ${r.round} · ${nameOf.get(r.subquestionNo) ?? "소문항 없음"} · 인용 문장 번호 ${r.quoteNo ?? "없음"}`,
      `질문 (유형 ${r.kind}): ${roundsGuard(r.question)}`,
      `답변: ${r.reply.trim() ? roundsGuard(r.reply) : "(비어 있음)"}`,
      "",
    );
  }
  out.push("</확인_문답>");
  return out.join("\n");
}

const ROUNDS_TAGS = ["문항", "답안_문장", "확인_문답"] as const;
const roundsGuard = (text: string) => guardTags(text, ROUNDS_TAGS);

function parseRoundsOutput(o: Record<string, unknown>, input: RoundsVerdictInput): RoundsVerdictResult | null {
  if (typeof o.verdict !== "string" || !(VERDICTS as readonly string[]).includes(o.verdict) || typeof o.reason !== "string" || !Array.isArray(o.mismatch_rounds)) {
    return null;
  }
  const verdict = o.verdict as Verdict;
  const reason = o.reason.replace(/\s*\n\s*/g, " ").trim();
  if (!reason || hasSentenceNo(reason)) return null;
  const known = new Set(input.rounds.map((r) => r.round));
  const rounds = [...new Set((o.mismatch_rounds as unknown[]).filter((n): n is number => typeof n === "number" && known.has(n)))].sort((a, b) => a - b);
  // 맞음·답 없음에는 어긋난 회차가 없다
  return { outcome: "judged", verdict, reason, mismatchRounds: verdict === "partial" || verdict === "mismatch" ? rounds : [] };
}
