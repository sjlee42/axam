// 확인 질문의 핵심 로직 (구현순서 B-5, FRD 7·8절). DB는 FollowupRepo로 받는다: 앱은 followup-repo.ts(서버 열쇠), 테스트는 가짜.
//
// 준비 (화면이 route로 부른다. AI를 기다리므로 제출 요청이나 화면 그리기에 묶지 않는다)
//   ① 답안 문장 나누기를 마저 한다 (제출이 거기서 멈췄을 수 있다)
//   ② 확인 질문이 없는 답안 칸마다 동시에 만든다. 사람의 몫 표시를 문장에 적고, 인용 문장 번호와 질문을 남긴다
//   ③ 만들기가 실패하거나 인용할 사람의 몫 문장이 없으면 교수가 골라 둔 공통 질문을 낸다
//   ④ 모든 칸이 정해지면 10분을 시작한다. 생성이 실패했고 공통 질문도 없는 칸이 있으면 시작하지 않고, 다시 부르면 그 칸만 다시 만든다
//      (인용할 사람의 몫 문장이 없는데 공통 질문도 없는 칸은 넘어간다)
// 빈 답안은 부르지 않고 공통 질문, 없으면 그 칸은 확인 질문 없이 넘어간다 (데이터구조 "빈 답안", 정하지 않은 것 15번의 제안).
// 낼 질문이 하나도 없으면 10분을 시작하고 바로 끝낸다.
import type { AiCallScope } from "../ai/claude";
import type { FollowupInput, FollowupKind, FollowupResult } from "../exam-ai/followup";
import type { Bundle, BundleRules } from "../exam-ai/judge";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { Database } from "../supabase/database.types";
import { DEADLINE_GRACE_SECONDS, followupDeadline, isPastDeadline } from "../rules";
import type { WriteResult } from "./exam-core";
import type { StudentSession } from "./session-core";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];

/** 확인 답 한 칸의 글 상한 (터무니없이 큰 글은 받지 않는다). */
export const MAX_FOLLOWUP_CHARS = 5_000;

export type FollowupAnswerContext = {
  answerId: number;
  bundle: Bundle | null;
  passage: string;
  subquestionPrompt: string;
  /** 제출한 답안의 문장 (확인 답변 문장 제외), 순서대로. */
  sentences: { id: number; position: number; body: string; isHumanPart: boolean | null }[];
  /** 같은 칸에서 시험 AI가 답한 글 (answered만). */
  aiReplies: string[];
  /** 이 칸에 확인 질문이 이미 있는지. */
  hasQuestion: boolean;
  /** 교수가 골라 둔 공통 질문. body는 응시 언어의 글(번역이 없으면 원문). 없으면 null. */
  common: { sampleId: number; kind: FollowupKind; body: string } | null;
};

export type FollowupRepo = {
  loadPrepareContext(attemptId: number, examId: number, language: ExamLanguage): Promise<{ rules: Record<Bundle, BundleRules>; answers: FollowupAnswerContext[] }>;
  /** 비어 있는 사람의 몫 표시만 적는다 (한 번 적히면 고정). 돌려주는 것은 적은 뒤 DB에 있는 값이다 (다른 요청이 먼저 적었을 수 있다). */
  markHumanParts(rows: { sentenceId: number; isHumanPart: boolean }[]): Promise<Map<number, boolean>>;
  /** 확인 질문 한 줄. 칸마다 하나라 다른 요청이 먼저 넣었거나 10분이 이미 시작됐으면 "duplicate". 인용 문장(sentenceId) 또는 공통 질문(sampleId) 하나. */
  insertQuestion(row: { answerId: number; kind: FollowupKind; body: string; sentenceId: number | null; sampleId: number | null }): Promise<"ok" | "duplicate">;
  /** 10분 시작 (followup_started_at, 비어 있을 때만 적는다). */
  startFollowup(attemptId: number): Promise<void>;
};

export type PrepareDeps = {
  repo: FollowupRepo;
  generate: (input: FollowupInput, scope: AiCallScope) => Promise<FollowupResult>;
  prompt: ExamAiPrompt;
  /** 답안 문장 나누기를 마저 한다 (submit-core.splitIntoSentences). */
  splitAnswers: () => Promise<void>;
  /** 낼 질문이 없을 때 확인 질문을 바로 끝낸다 (submit-core.submitFollowupCore, 10분 시작 뒤의 세션으로). */
  finish: () => Promise<void>;
};

export type PrepareResult = { ok: true; ready: boolean } | { ok: false; reason: "wrong_stage" };

type Resolved = "question" | "skipped" | "pending";

export async function prepareFollowupCore(session: StudentSession, deps: PrepareDeps): Promise<PrepareResult> {
  if (session.status === "translation_check" || session.status === "completed") return { ok: true, ready: true };
  if (session.status !== "followup" || session.language === null) return { ok: false, reason: "wrong_stage" };
  if (session.followupStartedAt !== null) return { ok: true, ready: true };

  // ①
  await deps.splitAnswers();
  const { rules, answers } = await deps.repo.loadPrepareContext(session.attemptId, session.examId, session.language);
  const scope: AiCallScope = { purpose: "followup_question", examId: session.examId, attemptId: session.attemptId };
  const language = session.language;

  // ② ③ 칸마다 동시에
  const resolved = await Promise.all(
    answers.map(async (a): Promise<Resolved> => {
      if (a.hasQuestion) return "question";
      // 공통 질문이 없을 때: 생성 실패(장애)만 다시 시도한다(FRD 8절). 빈 답안·인용할 문장 없음·표시 경쟁은
      // 다시 불러도 결과가 같으므로(표시는 한 번 적히면 고정) 그 칸은 넘어간다. 아니면 학생이 준비 화면에 멈춘다.
      const useCommon = async (retry: boolean): Promise<Resolved> => {
        if (!a.common) return retry ? "pending" : "skipped";
        await deps.repo.insertQuestion({ answerId: a.answerId, kind: a.common.kind, body: a.common.body, sentenceId: null, sampleId: a.common.sampleId });
        return "question"; // "duplicate"여도 이 칸에는 질문이 있다
      };
      if (a.sentences.length === 0) return useCommon(false);

      const rule = a.bundle ? rules[a.bundle] : undefined;
      const result = await deps.generate(
        {
          prompt: deps.prompt,
          bundle: a.bundle,
          kinds: rule?.followup_kinds ?? ["reason"],
          humanPart: a.bundle && a.bundle !== "A" ? (rule?.forbidden ?? []) : [],
          passage: a.passage,
          subquestionPrompt: a.subquestionPrompt,
          language,
          sentences: a.sentences.map((s) => ({ position: s.position, body: s.body })),
          aiReplies: a.aiReplies,
        },
        scope,
      );
      if (result.outcome === "failed") return useCommon(true);

      const byPosition = new Map(a.sentences.map((s) => [s.position, s]));
      const unmarked = result.humanPart
        .map((m) => ({ sentence: byPosition.get(m.position)!, isHumanPart: m.isHumanPart }))
        .filter((m) => m.sentence.isHumanPart === null)
        .map((m) => ({ sentenceId: m.sentence.id, isHumanPart: m.isHumanPart }));
      const stored = unmarked.length > 0 ? await deps.repo.markHumanParts(unmarked) : new Map<number, boolean>();
      if (result.outcome === "no_quote") return useCommon(false);

      // 인용 문장은 DB에 적힌 표시로도 사람의 몫이어야 한다 (같은 순간 다른 요청이 다르게 적었으면 공통 질문으로)
      const quote = byPosition.get(result.quotePosition)!;
      if ((stored.get(quote.id) ?? quote.isHumanPart) !== true) return useCommon(false);
      await deps.repo.insertQuestion({ answerId: a.answerId, kind: result.kind, body: result.question, sentenceId: quote.id, sampleId: null });
      return "question";
    }),
  );

  // ④
  if (resolved.includes("pending")) return { ok: true, ready: false };
  await deps.repo.startFollowup(session.attemptId);
  if (!resolved.includes("question")) await deps.finish();
  return { ok: true, ready: true };
}

// ---------- 확인 답 자동 저장 ----------

export type FollowupWriteRepo = {
  /** 이 응시의 그 소문항 답안 칸, 그 칸에 확인 질문이 있는지, 최근 확인 답. 다른 시험의 소문항이면 null. */
  findFollowupAnswer(attemptId: number, subquestionId: number): Promise<{ answerId: number; hasQuestion: boolean; latestBody: string | null } | null>;
  /** 확인 답변 줄 하나 쌓기. DB가 마감·단계로 막으면 그 이유. */
  insertFollowupRevision(answerId: number, body: string, pasted: boolean): Promise<"ok" | "past_deadline" | "wrong_stage">;
};

const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** 확인 답 자동 저장 (글 전체 한 줄 쌓기). 확인 질문 시작 + 10분 + 15초를 넘기면 서버도 DB도 막는다. 10분 시작 전에는 받지 않는다. */
export async function saveFollowupAnswerCore(
  session: StudentSession,
  input: { subquestionId: number; body: string; pasted: boolean },
  now: Date,
  repo: FollowupWriteRepo,
): Promise<WriteResult> {
  if (
    !input ||
    typeof input !== "object" ||
    !isPositiveInt(input.subquestionId) ||
    typeof input.body !== "string" ||
    typeof input.pasted !== "boolean" ||
    input.body.length > MAX_FOLLOWUP_CHARS
  ) {
    return { ok: false, reason: "invalid_input" };
  }
  if (session.status !== "followup" || session.followupStartedAt === null) return { ok: false, reason: "wrong_stage" };
  if (isPastDeadline(now, followupDeadline(session.followupStartedAt), DEADLINE_GRACE_SECONDS)) return { ok: false, reason: "past_deadline" };

  const answer = await repo.findFollowupAnswer(session.attemptId, input.subquestionId);
  if (!answer || !answer.hasQuestion) return { ok: false, reason: "unknown_subquestion" };
  if (!input.pasted && input.body === (answer.latestBody ?? "")) return { ok: true };

  const result = await repo.insertFollowupRevision(answer.answerId, input.body, input.pasted);
  return result === "ok" ? { ok: true } : { ok: false, reason: result };
}
