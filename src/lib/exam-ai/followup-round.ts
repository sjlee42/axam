// 확인 질문 회차 생성 함수 (11.25, 시험 전체 3회). 지시문은 followup-round-prompt.ts.
// 앱(학생 모듈의 확인 질문 준비, student/followup-core.ts)이 회차마다 한 번 부른다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 한 번 불러 두 가지를 같이 받는다.
//   * 아직 표시가 없는 답안 문장의 사람의 몫 여부: sentences.is_human_part에 적는다 (한 번 적히면 고정, 하이라이트 진하기도 쓴다).
//   * 사람의 몫 문장 하나를 인용한 질문. 인용 문장은 번호(시험 전체에서 이어 붙인 번호)로만 받는다. 문장 글은 화면이 sentences에서
//     그대로 보여 주므로 "답안에 없는 문장을 인용"하는 일이 생기지 않는다.
// 받는 것: 시험 전체의 소문항(제시문·발문·채점 기준·규칙표), 답안 문장, 시험 AI 대화, 앞 회차의 인용·질문·답.
// 서버가 다시 확인하는 것:
//   * 인용 문장은 사람의 몫이어야 한다.
//   * 1회차는 AI를 켠 소문항(묶음 B~D)에 사람의 몫 문장이 있으면 그 가운데서 인용해야 한다 (모든 학생이 같은 자리에서 받게).
//   * 질문 유형은 인용 문장이 속한 소문항의 규칙표 followup_kinds 안. A(와 묶음 없음)는 조건 변화를 쓰지 않는다.

import type { AiCallScope, AiFailure } from "../ai/claude";
import type { Bundle, ExamLanguage, FollowupKind } from "../db-enums";
import { FOLLOWUP_ROUND_TIMEOUT_MS, FOLLOWUP_ROUNDS } from "../rules";
import { callStructured, guardTags, LANGUAGE_NAME, type CallFn } from "./common";
import type { FollowupRoundPrompts } from "./followup-round-prompt";

export type RoundSubquestion = {
  /** 지시문 안에서 가리키는 번호 (1부터, 시험 순서). */
  no: number;
  questionPosition: number;
  /** 묶음 없음(null)은 AI 꺼짐이라 A처럼 다룬다. */
  bundle: Bundle | null;
  /** 규칙표의 이 묶음 followup_kinds. */
  kinds: FollowupKind[];
  /** 이 묶음에서 사람의 몫인 것 = 규칙표의 "하면 안 됨". A는 "답이 되는 것 전부". */
  humanPart: string[];
  passage: string;
  prompt: string;
  rubric: { name: string; description: string }[];
  /** 제출한 답안 문장. no는 시험 전체에서 이어 붙인 번호(1부터). isHumanPart가 null이면 아직 표시 없음. */
  sentences: { no: number; body: string; isHumanPart: boolean | null }[];
  /** 같은 칸에서 학생이 묻고 시험 AI가 답한 대화 (answered만). */
  aiTurns: { question: string; reply: string }[];
};

export type PreviousRound = {
  round: number;
  /** 인용한 문장 번호 (RoundSubquestion.sentences의 no). 공통 질문이면 null. */
  quoteNo: number | null;
  /** 질문이 속한 소문항 번호 (RoundSubquestion.no). */
  subquestionNo: number;
  kind: FollowupKind;
  question: string;
  /** 학생의 답 (그대로). */
  reply: string;
};

export type FollowupRoundInput = {
  prompts: FollowupRoundPrompts;
  /** 이번 회차 (1~3). 1이면 1회차 지시문, 아니면 되묻기 지시문. */
  round: number;
  language: ExamLanguage;
  subquestions: RoundSubquestion[];
  /** 앞 회차 (오래된 것부터). 1회차면 빈 배열. */
  previous: PreviousRound[];
};

export type RoundMark = { no: number; isHumanPart: boolean };
export type RoundFocus = "probe" | "next_item";

export type FollowupRoundResult =
  | { outcome: "generated"; marks: RoundMark[]; quoteNo: number; kind: FollowupKind; question: string; focus: RoundFocus | null }
  /** 인용할 사람의 몫 문장이 없다. 공통 질문으로 넘어간다. */
  | { outcome: "no_quote"; marks: RoundMark[] }
  | { outcome: "failed"; failure: AiFailure };

export type FollowupRoundDeps = { call: CallFn };

/** AI를 켠 소문항: 묶음 B~D. */
export const aiEnabled = (bundle: Bundle | null) => bundle !== null && bundle !== "A";

/** 고를 수 있는 질문 유형. A(와 묶음 없음)는 조건 변화를 쓰지 않는다: 기억을 묻는 문항이 적용을 묻는 문항으로 바뀐다. */
export function allowedRoundKinds(bundle: Bundle | null, kinds: FollowupKind[]): FollowupKind[] {
  const out = kinds.filter((k) => !(!aiEnabled(bundle) && k === "condition_change"));
  return out.length > 0 ? out : ["reason"];
}

const ALL_KINDS: FollowupKind[] = ["reason", "condition_change"];

function outputSchema(next: boolean) {
  return {
    type: "object",
    properties: {
      ...(next ? { focus: { type: "string", enum: ["probe", "next_item"] } } : {}),
      sentences: {
        type: "array",
        items: {
          type: "object",
          properties: { no: { type: "integer" }, is_human_part: { type: "boolean" } },
          required: ["no", "is_human_part"],
          additionalProperties: false,
        },
      },
      quote_no: { type: "integer" },
      kind: { type: "string", enum: ALL_KINDS },
      question: { type: "string" },
    },
    required: [...(next ? ["focus"] : []), "sentences", "quote_no", "kind", "question"],
    additionalProperties: false,
  };
}

export async function generateFollowupRound(input: FollowupRoundInput, scope: AiCallScope, deps: FollowupRoundDeps): Promise<FollowupRoundResult> {
  const all = input.subquestions.flatMap((s) => s.sentences);
  if (all.length === 0) return { outcome: "no_quote", marks: [] };
  const next = input.round > 1;

  const result = await callStructured(deps.call, scope, {
    prompt: next ? input.prompts.next : input.prompts.first,
    content: [{ type: "text", text: buildText(input) }],
    schema: outputSchema(next),
    timeoutMs: FOLLOWUP_ROUND_TIMEOUT_MS,
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };
  return parseOutput(result.value, input) ?? { outcome: "failed", failure: "api_error" };
}

function markLabel(v: boolean | null): string {
  return v === null ? "(표시 필요)" : v ? "(사람의 몫)" : "(개념 설명)";
}

export function buildText(input: FollowupRoundInput): string {
  const byQuestion = new Map<number, RoundSubquestion[]>();
  for (const s of input.subquestions) byQuestion.set(s.questionPosition, [...(byQuestion.get(s.questionPosition) ?? []), s]);
  const out: string[] = [
    "<시험>",
    `이번 회차: ${input.round} / ${FOLLOWUP_ROUNDS}`,
    `학생 응시 언어: ${LANGUAGE_NAME[input.language]} (question은 이 언어로)`,
    "</시험>",
    "",
  ];
  for (const [position, subs] of [...byQuestion.entries()].sort((a, b) => a[0] - b[0])) {
    out.push(`<문항 번호="${position}">`, `제시문:\n${subs[0].passage}`, `</문항>`, "");
    for (const s of subs) {
      const bundle = s.bundle ?? "A";
      const human = aiEnabled(s.bundle) ? s.humanPart : ["이 소문항의 답이 되는 것 전부 (AI 꺼짐)"];
      out.push(
        `<소문항 번호="${s.no}" 문항="${position}">`,
        `묶음: ${bundle}${aiEnabled(s.bundle) ? " (AI 켬)" : " (AI 꺼짐)"}`,
        "사람의 몫 (학생이 스스로 해야 하는 일):",
        ...human.map((x) => `  - ${x}`),
        `고를 수 있는 질문 유형: ${allowedRoundKinds(s.bundle, s.kinds).join(", ")}`,
        `발문: ${s.prompt}`,
        "채점 기준 항목:",
        ...(s.rubric.length ? s.rubric.map((r) => `  - ${r.name}${r.description ? `: ${r.description}` : ""}`) : ["  - 없음"]),
        "</소문항>",
        "",
      );
    }
  }
  out.push("<답안_문장>");
  for (const s of input.subquestions) {
    out.push(`[소문항 ${s.no}]`);
    if (s.sentences.length === 0) out.push("(빈 답안)");
    for (const x of s.sentences) out.push(`[${x.no}] ${markLabel(x.isHumanPart)} ${guard(x.body)}`);
  }
  out.push("</답안_문장>", "", "<시험_AI_대화>");
  const talks = input.subquestions.flatMap((s) => s.aiTurns.map((t, i) => `[소문항 ${s.no}] (${i + 1}) 학생: ${guard(t.question)}\nAI: ${guard(t.reply)}`));
  out.push(...(talks.length ? talks : ["없음"]), "</시험_AI_대화>");
  if (input.previous.length > 0) {
    out.push("", "<앞_회차>");
    for (const p of input.previous) {
      out.push(
        `회차 ${p.round} · 소문항 ${p.subquestionNo} · 인용 문장 ${p.quoteNo === null ? "없음 (공통 질문)" : `[${p.quoteNo}]`}`,
        `질문 (${p.kind}): ${guard(p.question)}`,
        `학생의 답: ${p.reply.trim() ? guard(p.reply) : "(비어 있음)"}`,
        "",
      );
    }
    out.push("</앞_회차>");
  }
  return out.join("\n");
}

/** 학생 글·AI 답변이 감싸는 표시. buildText가 쓰는 표시 전부다. */
const TAGS = ["시험", "문항", "소문항", "답안_문장", "시험_AI_대화", "앞_회차"] as const;

/** 학생 글·AI 답변이 감싸는 표시를 흉내 내 빠져나가지 못하게 한다. */
const guard = (text: string) => guardTags(text, TAGS);

function parseOutput(o: Record<string, unknown>, input: FollowupRoundInput): FollowupRoundResult | null {
  if (!Array.isArray(o.sentences) || !Number.isInteger(o.quote_no) || typeof o.question !== "string" || typeof o.kind !== "string") return null;
  const next = input.round > 1;
  let focus: RoundFocus | null = null;
  if (next) {
    if (o.focus !== "probe" && o.focus !== "next_item") return null;
    focus = o.focus;
  }

  // 표시는 표시가 없던 문장 하나에 하나씩 (빠짐·덧붙임·겹침 없이). 이미 표시가 있는 문장을 다시 적으면 그 줄은 버린다.
  const sentenceOf = new Map(input.subquestions.flatMap((s) => s.sentences.map((x) => [x.no, { sub: s, sentence: x }] as const)));
  const unmarked = new Set([...sentenceOf.values()].filter((v) => v.sentence.isHumanPart === null).map((v) => v.sentence.no));
  const marks = new Map<number, boolean>();
  for (const m of o.sentences as unknown[]) {
    if (typeof m !== "object" || m === null) return null;
    const { no, is_human_part } = m as Record<string, unknown>;
    if (typeof no !== "number" || typeof is_human_part !== "boolean" || !sentenceOf.has(no) || marks.has(no)) return null;
    if (unmarked.has(no)) marks.set(no, is_human_part);
  }
  if (marks.size !== unmarked.size) return null;
  const markList = [...marks.entries()].map(([no, isHumanPart]) => ({ no, isHumanPart }));
  const human = (no: number) => {
    const v = sentenceOf.get(no)!;
    return v.sentence.isHumanPart ?? marks.get(no) ?? false;
  };

  const quote = o.quote_no as number;
  if (quote === 0) {
    // 사람의 몫 문장이 정말 하나도 없을 때만 인정한다
    return [...sentenceOf.keys()].some(human) ? null : { outcome: "no_quote", marks: markList };
  }
  const found = sentenceOf.get(quote);
  if (!found || !human(quote)) return null; // 답안에 없는 문장, 또는 개념 설명 문장
  if (input.round === 1) {
    const aiOnHuman = input.subquestions.some((s) => aiEnabled(s.bundle) && s.sentences.some((x) => human(x.no)));
    if (aiOnHuman && !aiEnabled(found.sub.bundle)) return null; // 1회차는 AI를 켠 소문항에서
  }
  if (!(allowedRoundKinds(found.sub.bundle, found.sub.kinds) as string[]).includes(o.kind)) return null;
  const question = o.question.trim();
  if (!question) return null;
  return { outcome: "generated", marks: markList, quoteNo: quote, kind: o.kind as FollowupKind, question, focus };
}
