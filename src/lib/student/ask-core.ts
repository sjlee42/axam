// 시험 AI 질문·거절 신고의 핵심 로직. 처리 순서:
//   ① 서버 규칙: 응시 중인지, 마감 전인지, (순서대로 풀기면) 지금 열린 소문항인지, AI 꺼짐(A 묶음)이 아닌지, 남은 횟수가 있는지
//      → 아니면 Claude를 부르지 않는다
//      남은 횟수는 답안 칸을 잡은 뒤에 센다. 같은 칸의 다른 질문이 진행 중이거나 대화 수 상한(거절·장애 포함)에 닿았으면
//      칸을 잡지 못하고 Claude도 부르지 않는다
//   ② 판정 함수: 허용 판별과 답변 또는 거절
//   ③ 응답이 왔을 때 마감이 지났으면(여유 없이) 남기지도 보여 주지도 않는다
//   ④ 대화 줄 남기기. 동시에 온 질문은 DB가 답안 칸을 잠가 마지막으로 막는다
import type { BundleRules, JudgeInput, JudgeResult, JudgeScope, PageRef, PriorTurn } from "../exam-ai/judge";
import type { Bundle } from "../db-enums";
import type { MaterialDoc, MaterialUnit } from "../exam-ai/materials";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import { AI_ASK_LEASE_SECONDS, isPastDeadline, maxAiTurns } from "../rules";
import { countAnswered } from "./common";
import type { TurnView, WriteResult } from "./exam-core";
import type { StudentSession } from "./session-core";
import { isPositiveInt } from "../ids";
import { isOpenForWriting, type SequenceGate } from "./sequential";

/** 질문 하나의 최대 길이. 답안 칸 글을 통째로 붙여 넣어 평가를 받으려는 것도 이 선에서 걸린다. */
export const MAX_QUESTION_CHARS = 2000;

export type AskContext = {
  answerId: number;
  /** 소문항 순서대로 풀기와 지금 열린 소문항. 켠 시험은 지금 열린 소문항에서만 묻는다 (낸 소문항·뒤 소문항은 안 됨). */
  gate: SequenceGate;
  bundle: Bundle | null;
  aiQuestionLimit: number;
  /** 이 소문항 묶음의 규칙 (규칙표). A·묶음 없음이면 null일 수 있다. */
  rules: BundleRules | null;
  passage: string;
  subquestionPrompt: string;
  examForbidden: JudgeInput["examForbidden"];
  /** 강의자료 (쪽 글자 없이). 글자는 loadMaterialPages로 받는다. */
  materials: { materialId: number; title: string; unit: MaterialUnit; pageCount: number }[];
};

export type TurnRow = { question: string; outcome: JudgeResult["outcome"]; reason: string; reply: string | null; citedPages: PageRef[] };

export type AskRepo = {
  /** 이 응시의 그 소문항. 다른 시험의 소문항이면 null. */
  loadAskContext(attemptId: number, examId: number, subquestionId: number): Promise<AskContext | null>;
  /** 같은 답안 칸의 앞선 대화, 오래된 것부터. 남은 횟수도 여기서 센다. 칸을 잡은 뒤에 읽어야 앞 질문의 줄까지 들어 있다. */
  loadHistory(answerId: number): Promise<PriorTurn[]>;
  /** 강의자료 하나의 쪽 글자 (쪽 번호 순). 덜 옮겨졌거나 쪽 수와 다르면 던진다 (자료 없이 답하지 않는다). */
  loadMaterialPages(materialId: number, pageCount: number): Promise<MaterialDoc["pages"]>;
  /** 지금의 응시 마감 (기다리는 사이 연장됐을 수 있다). 응시 중이 아니면 null. */
  currentDeadline(attemptId: number): Promise<Date | null>;
  /**
   * 대화 줄 하나. 저장했으면 그 줄이 답안 칸에서 몇 번째인지(오래된 것부터 1, id 순).
   * 질문 전에 읽은 기록으로 세면 두 탭에서 동시에 물었을 때 번호가 겹쳐 [AI 거절 신고]가 다른 대화를 가리킨다.
   * DB가 막으면 그 이유 ('limit' = 질문 횟수 넘김).
   */
  insertTurn(
    answerId: number,
    turn: TurnRow,
  ): Promise<{ ok: true; turnNo: number } | { ok: false; reason: "limit" | "past_deadline" | "wrong_stage" | "subquestion_closed" }>;
  /**
   * 답안 칸을 잡는다 (DB 함수 begin_ai_ask). 칸 줄을 잠그고 보므로 동시에 온 질문도 하나만 잡는다.
   * 'busy' = 같은 칸의 다른 질문이 아직 진행 중(임대가 남음), 'turn_limit' = 그 칸의 대화 줄(거절·장애 포함)이 maxTurns 이상.
   */
  beginAsk(answerId: number, maxTurns: number, leaseSeconds: number): Promise<{ ok: true; token: string } | { ok: false; reason: "busy" | "turn_limit" }>;
  /** 잡은 칸을 놓는다. 그 사이 임대가 끝나 다른 질문이 잡았으면(토큰이 다르면) 그대로 둔다. */
  endAsk(answerId: number, token: string): Promise<void>;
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
      reason:
        | "invalid_input"
        | "wrong_stage"
        | "past_deadline"
        | "unknown_subquestion"
        | "subquestion_closed"
        | "ai_off"
        | "no_questions_left"
        | "ai_unavailable"
        | "busy"
        | "turn_limit";
    };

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
  if (!isOpenForWriting(ctx.gate, input.subquestionId)) return { ok: false, reason: "subquestion_closed" };
  if (ctx.bundle === null || ctx.bundle === "A" || ctx.rules === null) return { ok: false, reason: "ai_off" };

  // 답안 칸 잡기 (DB 함수가 칸 줄을 잠그고 진행 중인 질문·대화 수 상한을 본다). 동시에 온 질문은 하나만 여기를 넘는다.
  const lease = await deps.repo.beginAsk(ctx.answerId, maxAiTurns(ctx.aiQuestionLimit), AI_ASK_LEASE_SECONDS);
  if (!lease.ok) return { ok: false, reason: lease.reason };
  try {
    return await askHeld(session, session.language, question, { ...ctx, bundle: ctx.bundle, rules: ctx.rules }, deps);
  } finally {
    // 놓지 못해도 임대 시간이 지나면 풀린다. 답은 이미 정해졌으니 학생 응답을 실패로 바꾸지 않는다.
    await deps.repo.endAsk(ctx.answerId, lease.token).catch((e) => console.error("ai ask lease release failed", e));
  }
}

/** 답안 칸을 잡은 뒤: 남은 횟수 → ②~④. */
async function askHeld(
  session: StudentSession,
  language: NonNullable<StudentSession["language"]>,
  question: string,
  ctx: AskContext & { bundle: Exclude<Bundle, "A">; rules: BundleRules },
  deps: AskDeps,
): Promise<AskResult> {
  const history = await deps.repo.loadHistory(ctx.answerId);
  const answeredBefore = countAnswered(history);
  if (answeredBefore >= ctx.aiQuestionLimit) return { ok: false, reason: "no_questions_left" };

  // ② 판정
  const materials: MaterialDoc[] = await Promise.all(
    ctx.materials.map(async (m) => ({ materialId: m.materialId, title: m.title, unit: m.unit, pages: await deps.repo.loadMaterialPages(m.materialId, m.pageCount) })),
  );
  const result = await deps.judge(
    {
      prompt: deps.prompt,
      bundle: ctx.bundle,
      rules: ctx.rules,
      passage: ctx.passage,
      subquestionPrompt: ctx.subquestionPrompt,
      examForbidden: ctx.examForbidden,
      language,
      materials,
      history,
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

/** [AI 거절 신고]: 기록만 남긴다 (시험 중에 다투지 않는다). 거절된 대화만 받는다. */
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
