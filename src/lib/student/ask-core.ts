// 시험 AI 질문·거절 신고의 핵심 로직 (구현순서 B-4). FRD 6절 "시험 AI" 처리 순서:
//   ① 서버 규칙: 응시 중인지, 마감 전인지, AI 꺼짐(A 묶음)이 아닌지, 남은 횟수가 있는지 → 아니면 Claude를 부르지 않는다
//   ② 판정 함수(A-2): 허용 판별과 답변 또는 거절
//   ③ 응답이 왔을 때 마감이 지났으면(여유 없이) 남기지도 보여 주지도 않는다 (데이터구조 "응답을 기다리던 AI 질문")
//   ④ 대화 줄 남기기. 동시에 온 질문은 DB가 답안 칸을 잠가 마지막으로 막는다 (서버 규칙 9)
import type { BundleRules, Bundle, JudgeInput, JudgeResult, JudgeScope, PageRef, PriorTurn } from "../exam-ai/judge";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import { isPastDeadline } from "../rules";
import { countAnswered } from "./common";
import type { TurnView, WriteResult } from "./exam-core";
import type { StudentSession } from "./session-core";

/** 질문 하나의 최대 길이. 답안 칸 글을 통째로 붙여 넣어 평가를 받으려는 것도 이 선에서 걸린다. */
export const MAX_QUESTION_CHARS = 2000;

export type AskContext = {
  answerId: number;
  bundle: Bundle | null;
  aiQuestionLimit: number;
  /** 이 소문항 묶음의 규칙 (규칙표). A·묶음 없음이면 null일 수 있다. */
  rules: BundleRules | null;
  passage: string;
  subquestionPrompt: string;
  examForbidden: JudgeInput["examForbidden"];
  /** 근거 자료 (PDF 본문 없이). 본문은 loadMaterialPdf로 받는다. */
  materials: { materialId: number; title: string; pageCount: number }[];
  /** 같은 답안 칸의 앞선 대화, 오래된 것부터. 남은 횟수도 여기서 센다. */
  history: PriorTurn[];
};

export type TurnRow = { question: string; outcome: JudgeResult["outcome"]; reason: string; reply: string | null; citedPages: PageRef[] };

export type AskRepo = {
  /** 이 응시의 그 소문항. 다른 시험의 소문항이면 null. */
  loadAskContext(attemptId: number, examId: number, subquestionId: number): Promise<AskContext | null>;
  /** 근거 자료 PDF (base64). */
  loadMaterialPdf(materialId: number): Promise<string>;
  /** 지금의 응시 마감 (기다리는 사이 연장됐을 수 있다). 응시 중이 아니면 null. */
  currentDeadline(attemptId: number): Promise<Date | null>;
  /**
   * 대화 줄 하나. 저장했으면 그 줄이 답안 칸에서 몇 번째인지(오래된 것부터 1, id 순).
   * 질문 전에 읽은 기록으로 세면 두 탭에서 동시에 물었을 때 번호가 겹쳐 [AI 거절 신고]가 다른 대화를 가리킨다.
   * DB가 막으면 그 이유 ('limit' = 질문 횟수 넘김).
   */
  insertTurn(answerId: number, turn: TurnRow): Promise<{ ok: true; turnNo: number } | { ok: false; reason: "limit" | "past_deadline" | "wrong_stage" }>;
};

export type AskDeps = {
  repo: AskRepo;
  judge: (input: JudgeInput, scope: JudgeScope) => Promise<JudgeResult>;
  prompt: ExamAiPrompt;
  now: () => Date;
};

export type AskResult =
  | { ok: true; turn: TurnView; aiQuestionsLeft: number }
  | {
      ok: false;
      reason: "invalid_input" | "wrong_stage" | "past_deadline" | "unknown_subquestion" | "ai_off" | "no_questions_left" | "ai_unavailable";
    };

const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

export async function askExamAiCore(
  session: StudentSession,
  input: { subquestionId: number; question: string },
  deps: AskDeps,
): Promise<AskResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.subquestionId) || typeof input.question !== "string") {
    return { ok: false, reason: "invalid_input" };
  }
  const question = input.question.trim();
  if (!question || question.length > MAX_QUESTION_CHARS) return { ok: false, reason: "invalid_input" };

  // ① 서버 규칙
  if (session.status !== "in_progress" || session.language === null) return { ok: false, reason: "wrong_stage" };
  if (isPastDeadline(deps.now(), session.deadline, 0)) return { ok: false, reason: "past_deadline" };

  const ctx = await deps.repo.loadAskContext(session.attemptId, session.examId, input.subquestionId);
  if (!ctx) return { ok: false, reason: "unknown_subquestion" };
  if (ctx.bundle === null || ctx.bundle === "A" || ctx.rules === null) return { ok: false, reason: "ai_off" };
  const answeredBefore = countAnswered(ctx.history);
  if (answeredBefore >= ctx.aiQuestionLimit) return { ok: false, reason: "no_questions_left" };

  // ② 판정
  const materials = await Promise.all(
    ctx.materials.map(async (m) => ({ ...m, pdfBase64: await deps.repo.loadMaterialPdf(m.materialId) })),
  );
  const result = await deps.judge(
    {
      prompt: deps.prompt,
      bundle: ctx.bundle,
      rules: ctx.rules,
      passage: ctx.passage,
      subquestionPrompt: ctx.subquestionPrompt,
      examForbidden: ctx.examForbidden,
      language: session.language,
      materials,
      history: ctx.history,
      question,
    },
    { purpose: "exam_ai", examId: session.examId, attemptId: session.attemptId },
  );

  // ③ 늦게 온 응답
  const deadline = await deps.repo.currentDeadline(session.attemptId);
  if (deadline === null) return { ok: false, reason: "wrong_stage" };
  if (isPastDeadline(deps.now(), deadline, 0)) return { ok: false, reason: "past_deadline" };

  // ④ 대화 줄
  const row: TurnRow =
    result.outcome === "failed"
      ? { question, outcome: "failed", reason: result.failure, reply: null, citedPages: [] }
      : { question, outcome: result.outcome, reason: result.reason, reply: result.reply, citedPages: result.citedPages };
  const inserted = await deps.repo.insertTurn(ctx.answerId, row);
  if (!inserted.ok) {
    if (result.outcome === "failed") return { ok: false, reason: "ai_unavailable" };
    return { ok: false, reason: inserted.reason === "limit" ? "no_questions_left" : inserted.reason };
  }

  const answered = answeredBefore + (row.outcome === "answered" ? 1 : 0);
  return {
    ok: true,
    turn: {
      turnNo: inserted.turnNo,
      question,
      outcome: row.outcome,
      reply: row.reply,
      citedPages: row.citedPages,
      reported: false,
    },
    aiQuestionsLeft: Math.max(0, ctx.aiQuestionLimit - answered),
  };
}

// ---------- AI 거절 신고 ----------

export type RefusalRepo = {
  /** 이 응시의 그 소문항 답안 칸에서 turnNo번째 대화 (오래된 것부터 1). */
  findTurn(attemptId: number, subquestionId: number, turnNo: number): Promise<{ id: number; outcome: string } | null>;
  /** 이미 신고했으면 "duplicate". */
  insertRefusalReport(turnId: number): Promise<"ok" | "duplicate">;
};

/** [AI 거절 신고]: 기록만 남긴다 (시험 중에 다투지 않는다). 거절된 대화만 받는다 (서버 규칙 10). */
export async function reportRefusalCore(
  session: StudentSession,
  input: { subquestionId: number; turnNo: number },
  repo: RefusalRepo,
): Promise<WriteResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.subquestionId) || !isPositiveInt(input.turnNo)) {
    return { ok: false, reason: "invalid_input" };
  }
  if (session.status !== "in_progress") return { ok: false, reason: "wrong_stage" };
  const turn = await repo.findTurn(session.attemptId, input.subquestionId, input.turnNo);
  if (!turn || turn.outcome !== "refused") return { ok: false, reason: "invalid_input" };
  await repo.insertRefusalReport(turn.id); // "duplicate"면 이미 신고됨
  return { ok: true };
}
