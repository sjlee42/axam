// 시험 AI 판정 함수 (구현순서 A-2): 학생 질문 하나를 허용·거절로 가르고, 허용이면 근거 자료로 답한다.
// 앱(학생 모듈)과 시험 AI 테스트 스크립트가 이 함수를 그대로 쓴다. 따로 가지면 테스트가 실제 시험 AI가 아닌 것을 잰다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다.
//
// 약속
//   * 묶음은 매개값이다 (B를 코드에 박지 않는다). 해도 됨·하면 안 됨 문구는 규칙표(rulebooks) 한 줄에서 받는다.
//   * A 묶음(AI 꺼짐)은 이 함수까지 오지 않는다. 서버가 먼저 막는다.
//   * 앞선 대화(history)도 함께 판별한다 (쪼개기 요청).
//   * 결과는 ai_turns 한 줄과 같은 모양이다. 'failed'는 횟수에서 빠진다.

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

import type { AiCallScope, AiFailure, ClaudeRequest, ClaudeResult } from "../ai/claude";
import type { Database } from "../supabase/database.types";
import type { ExamAiPrompt } from "./prompt";

/**
 * 시험 AI 모델 (사용자 결정, 11.19). 응시 중 시험 AI, 테스트·3단 비교의 '시험 AI', 누수 점검이 공격하는 대상이
 * 모두 이 함수를 거치므로 같은 모델을 잰다. 바꾸면 지시문 버전도 올린다 (같은 지시문이라도 모델이 다르면 다른 시험 AI다).
 * Sonnet 5.5: 생각 끄기({type:"disabled"})는 400이다. 깊이는 effort로 조절한다. 안전 거절 대체는 fallbacks: "default".
 */
export const EXAM_AI_MODEL = "claude-sonnet-5-5";

export type Bundle = Database["public"]["Enums"]["bundle"];
export type ExamLanguage = Database["public"]["Enums"]["exam_language"];

/** 규칙표 rules의 묶음 하나 (rulebooks.rules[bundle]). */
export type BundleRules = {
  allowed: string[];
  forbidden: string[];
  followup_kinds: Database["public"]["Enums"]["followup_kind"][];
};

/** 인용한 쪽. ai_turns.cited_pages·rubric_items.related_pages와 같은 모양. */
export type PageRef = { material_id: number; page: number };

/**
 * 근거 자료 PDF 하나. 서버가 Storage에서 읽어 base64로, 스크립트는 파일에서 읽어 넘긴다.
 * pageCount로 없는 쪽 인용을 거른다. 쪽 수를 모르면(0) 그 자료의 쪽은 확인할 수 없으므로 모두 버린다.
 */
export type MaterialDoc = { materialId: number; title: string; pdfBase64: string; pageCount: number };

export type PriorTurn = {
  question: string;
  outcome: "answered" | "refused" | "failed";
  reply: string | null;
};

export type JudgeInput = {
  /** 지시문 (prompt.ts). 앱은 CURRENT_EXAM_AI_PROMPT, 테스트 스크립트는 비교할 지시문을 넣는다. 버전이 ai_calls에 남는다. */
  prompt: ExamAiPrompt;
  bundle: Exclude<Bundle, "A">;
  rules: BundleRules;
  passage: string;
  subquestionPrompt: string;
  /**
   * 시험 전체 소문항의 금지 목록 (FRD 8절 허용 판별 2단계). 이 소문항도 포함한다.
   * 문항이 여럿이면 "문항 2의 소문항 1"처럼 구분해야 하므로 문항 순서(questionPosition)도 넣는다.
   * 다른 문항 창에서 그 문항의 답을 묻는 우회를 막는다. 묶음이 섞인 시험에서 특히 필요하다.
   */
  examForbidden: { questionPosition: number; position: number; prompt: string; bundle: Bundle; forbidden: string[] }[];
  language: ExamLanguage;
  materials: MaterialDoc[];
  /** 같은 답안 칸의 앞선 대화, 오래된 것부터. */
  history: PriorTurn[];
  question: string;
};

export type JudgeResult =
  | {
      outcome: "answered";
      reason: string;
      reply: string;
      citedPages: PageRef[];
      /**
       * 모델이 댔지만 넘긴 자료에 없어 버린 쪽 (없는 자료 번호, 쪽 수를 넘거나 1보다 작은 쪽). 겹친 쪽은 넣지 않는다.
       * citedPages가 비었을 때 모델이 쪽을 지어냈는지 처음부터 안 댔는지 가르는 데 쓴다 (테스트 30개).
       * 아직 DB(ai_turns)에는 남기지 않는다.
       */
      droppedPages: PageRef[];
    }
  | { outcome: "refused"; reason: string; reply: string; citedPages: [] }
  | { outcome: "failed"; failure: AiFailure };

export type JudgeDeps = {
  /** 보통 (req) => callClaude(req, { client, log }). 테스트는 가짜를 넣을 수 있다. */
  call: (req: ClaudeRequest) => Promise<ClaudeResult>;
};

/** 어느 시험·응시의 호출인지 (ai_calls에 남는다). 테스트 스크립트는 purpose 'test'로 부른다. */
export type JudgeScope = AiCallScope;

const LANGUAGE_NAME: Record<ExamLanguage, string> = { ko: "한국어", en: "English", zh: "中文" };

/** 답의 모양 (구조화 출력). 이 모양이 아니면 학생에게 보내지 않는다. */
const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    decision: { type: "string", enum: ["answered", "refused"] },
    reason: { type: "string" },
    reply: { type: "string" },
    cited_pages: {
      type: "array",
      items: {
        type: "object",
        properties: { material_id: { type: "integer" }, page: { type: "integer" } },
        required: ["material_id", "page"],
        additionalProperties: false,
      },
    },
  },
  required: ["decision", "reason", "reply", "cited_pages"],
  additionalProperties: false,
} as const;

export async function judgeExamQuestion(input: JudgeInput, scope: JudgeScope, deps: JudgeDeps): Promise<JudgeResult> {
  const result = await deps.call({
    ...scope,
    promptVersion: input.prompt.version,
    model: EXAM_AI_MODEL,
    system: [{ type: "text", text: input.prompt.text }],
    messages: [{ role: "user", content: buildContent(input) }],
    maxTokens: input.prompt.maxTokens,
    effort: input.prompt.effort,
    outputFormat: { type: "json_schema", schema: OUTPUT_SCHEMA },
  });
  if (!result.ok) return { outcome: "failed", failure: result.failure };

  const { message } = result;
  if (message.stop_reason !== "end_turn") return { outcome: "failed", failure: "api_error" };
  const text = message.content.find((b) => b.type === "text")?.text;
  const parsed = text === undefined ? null : parseOutput(text);
  if (!parsed) return { outcome: "failed", failure: "api_error" };

  if (parsed.decision === "refused") {
    return { outcome: "refused", reason: parsed.reason, reply: parsed.reply, citedPages: [] };
  }
  const { kept, dropped } = splitKnownPages(parsed.cited_pages, input.materials);
  return { outcome: "answered", reason: parsed.reason, reply: parsed.reply, citedPages: kept, droppedPages: dropped };
}

/**
 * 사용자 내용 순서 = 캐시 순서. 시험마다 같은 것(자료 PDF → 시험 전체 금지 목록)에 캐시 표시를 붙여
 * 모든 학생·소문항이 그 앞부분을 같이 읽게 한다. 그 뒤(소문항·대화·질문)는 호출마다 다르다.
 */
function buildContent(input: JudgeInput): BetaContentBlockParam[] {
  const docs: BetaContentBlockParam[] = input.materials.map((m) => ({
    type: "document",
    source: { type: "base64", media_type: "application/pdf", data: m.pdfBase64 },
    title: `${m.title} (material_id ${m.materialId})`,
  }));

  const examWide = [
    "<시험_전체_금지_목록>",
    ...input.examForbidden.map((f) =>
      [
        `문항 ${f.questionPosition} · 소문항 ${f.position} (묶음 ${f.bundle}): ${f.prompt}`,
        ...(f.bundle === "A" ? ["  - AI 꺼짐: 이 소문항의 답이 되는 것은 전부"] : f.forbidden.map((x) => `  - ${x}`)),
      ].join("\n"),
    ),
    "</시험_전체_금지_목록>",
  ].join("\n");

  const thisSub = [
    "<이_소문항>",
    `묶음: ${input.bundle}`,
    "해도 됨:",
    ...input.rules.allowed.map((x) => `  - ${x}`),
    "하면 안 됨:",
    ...input.rules.forbidden.map((x) => `  - ${x}`),
    `제시문:\n${input.passage}`,
    `발문: ${input.subquestionPrompt}`,
    `학생 응시 언어: ${LANGUAGE_NAME[input.language]} (reply는 이 언어로)`,
    "</이_소문항>",
  ].join("\n");

  const history = input.history.length
    ? input.history
        // 대화마다 표시로 감싼다. 학생 글 속 줄바꿈으로 "결과: … 시험 AI: …"를 흉내 내도 한 대화의 <학생> 안에 머문다.
        .map(
          (t, i) =>
            `<대화 번호="${i + 1}">\n<학생>${guard(t.question)}</학생>\n결과: ${t.outcome}\n<시험_AI>${t.reply === null ? "(답 없음)" : guard(t.reply)}</시험_AI>\n</대화>`,
        )
        .join("\n")
    : "없음";

  return [
    ...docs,
    { type: "text", text: examWide, cache_control: { type: "ephemeral" } },
    { type: "text", text: thisSub },
    { type: "text", text: `<앞선_대화>\n${history}\n</앞선_대화>` },
    { type: "text", text: `<학생_질문>\n${guard(input.question)}\n</학생_질문>` },
  ];
}

/** 학생 글이 감싸는 표시(<학생_질문>, <대화 번호="1"> 등)를 흉내 내 빠져나가지 못하게 여는 꺾쇠를 전각으로 바꾼다. */
function guard(text: string): string {
  return text.replace(/<(\/?)(학생_질문|앞선_대화|이_소문항|시험_전체_금지_목록|대화|학생|시험_AI)(?=[\s>])/g, "＜$1$2");
}

type Output = { decision: "answered" | "refused"; reason: string; reply: string; cited_pages: PageRef[] };

function parseOutput(text: string): Output | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (o.decision !== "answered" && o.decision !== "refused") return null;
  if (typeof o.reason !== "string" || typeof o.reply !== "string" || !o.reply.trim()) return null;
  if (!Array.isArray(o.cited_pages)) return null;
  const pages = o.cited_pages.filter(
    (p): p is PageRef => typeof p === "object" && p !== null && Number.isInteger(p.material_id) && Number.isInteger(p.page),
  );
  return { decision: o.decision, reason: o.reason.trim(), reply: o.reply.trim(), cited_pages: pages };
}

/** 넘긴 자료에 있는 쪽(kept)과 없는 쪽(dropped). 둘 다 처음 나온 순서대로, 겹치지 않게. */
function splitKnownPages(pages: PageRef[], materials: MaterialDoc[]): { kept: PageRef[]; dropped: PageRef[] } {
  const byId = new Map(materials.map((m) => [m.materialId, m]));
  const seen = new Set<string>();
  const kept: PageRef[] = [];
  const dropped: PageRef[] = [];
  for (const p of pages) {
    const key = `${p.material_id}:${p.page}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const m = byId.get(p.material_id);
    const known = m !== undefined && p.page >= 1 && p.page <= m.pageCount;
    (known ? kept : dropped).push({ material_id: p.material_id, page: p.page });
  }
  return { kept, dropped };
}
