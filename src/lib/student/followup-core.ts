// 확인 질문의 핵심 로직 (11.25부터 시험 전체 3회). DB는 FollowupRepo로 받는다: 앱은 followup-repo.ts(서버 열쇠), 테스트는 가짜.
//
// 흐름: 시험 답안 전체를 낸 뒤(순서대로 풀기면 마지막 소문항을 낸 뒤) 확인 질문 중이 된다.
//   회차마다: 질문을 만든다(화면은 기다림) → 질문 줄이 들어간 순간부터 5분 → 학생이 [이 답 내기] 또는 5분이 끝나 서버가 낸다 → 다음 회차.
//   전원 3회 고정이다. 충분히 답해도 일찍 끝내지 않는다. 3회차를 내면 확인 질문이 끝난다 (submit-core.submitFollowupCore).
//
// 준비 (화면이 route로 부른다. AI를 기다리므로 제출 요청이나 화면 그리기에 묶지 않는다)
//   ① 답안 문장 나누기를 마저 한다 (제출이 거기서 멈췄을 수 있다)
//   ② 열린 회차가 있으면: 5분 + 여유가 지났으면 서버가 낸다, 아니면 할 일 없음
//   ③ 3회를 다 냈으면 확인 질문을 끝낸다
//   ④ 다음 회차를 만든다 (exam-ai/followup-round.ts). 아직 표시가 없는 문장의 사람의 몫 표시를 적고, 인용 문장과 질문을 남긴다.
//      1회차 질문 줄을 넣으면 확인 질문 시작 시각(attempts.followup_started_at)을 적는다.
//   ⑤ 만들기가 실패하면 교수가 골라 둔 공통 질문(앞 회차에서 안 쓴 것)을 낸다. 공통 질문도 없으면 낸 것이 없으니 화면이 잠시 뒤 다시 부른다.
//      인용할 사람의 몫 문장이 없는데(빈 답안 포함) 남은 공통 질문도 없으면, 더 물을 것이 없으므로 확인 질문을 끝낸다.
//
// 예전 응시(11.25 전, 답안 칸마다 1개·10분)가 아직 확인 질문 중이면 회차 없이 시작 시각만 있다. 그런 응시는 확인 질문을 끝낸다
// (submit-core.catchUpSubmission이 화면을 그릴 때 먼저 한다).
import type { AiCallScope } from "../ai/claude";
import type { FollowupRoundInput, FollowupRoundResult, PreviousRound, RoundSubquestion } from "../exam-ai/followup-round";
import { aiEnabled } from "../exam-ai/followup-round";
import type { FollowupRoundPrompts } from "../exam-ai/followup-round-prompt";
import type { BundleRules } from "../exam-ai/judge";
import type { Bundle, ExamLanguage, FollowupKind } from "../db-enums";
import { DEADLINE_GRACE_SECONDS, FOLLOWUP_ROUNDS, followupRoundDeadline, isPastDeadline } from "../rules";
import type { WriteResult } from "./exam-core";
import type { StudentSession } from "./session-core";
import { isPositiveInt } from "../ids";

/** 확인 답 한 칸의 글 상한 (터무니없이 큰 글은 받지 않는다). */
export const MAX_FOLLOWUP_CHARS = 5_000;

/** 응시의 회차 한 줄. reply는 그 회차의 가장 최근 확인 답 (없으면 빈 글). */
export type RoundRow = {
  id: number;
  round: number;
  answerId: number;
  sentenceId: number | null;
  sampleId: number | null;
  kind: FollowupKind;
  body: string;
  createdAt: Date;
  submitted: boolean;
  reply: string;
};

/** 지금 열린 회차 = 가장 최근 회차이고 아직 내지 않은 것. 없으면 null (다음 회차를 만들 차례이거나 다 냈다). */
export function openRound<T extends { round: number; submitted: boolean }>(rounds: readonly T[]): T | null {
  const last = [...rounds].sort((a, b) => a.round - b.round).at(-1);
  return last && !last.submitted ? last : null;
}

/** 예전 흐름(답안 칸마다 1개)으로 시작한 응시: 시작 시각은 있는데 회차가 없다. */
export const isLegacyFollowup = (session: StudentSession, roundCount: number) => session.followupStartedAt !== null && roundCount === 0;

export type RoundSubContext = {
  answerId: number;
  subquestionId: number;
  questionPosition: number;
  position: number;
  bundle: Bundle | null;
  passage: string;
  prompt: string;
  rubric: { name: string; description: string }[];
  /** 제출한 답안의 문장 (확인 답변 문장 제외), 순서대로. */
  sentences: { id: number; position: number; body: string; isHumanPart: boolean | null }[];
  /** 같은 칸의 시험 AI 대화 (answered만, 오래된 것부터). */
  aiTurns: { question: string; reply: string }[];
  /** 교수가 골라 둔 공통 질문. body는 응시 언어의 글(번역이 없으면 원문). */
  commons: { sampleId: number; kind: FollowupKind; body: string }[];
};

export type FollowupRepo = {
  /** 시험의 소문항(시험 순서)과 이 응시의 답안·대화, 회차(회차 순, 각 회차의 최근 확인 답). */
  loadRoundContext(attemptId: number, examId: number, language: ExamLanguage): Promise<{ rules: Record<Bundle, BundleRules>; subs: RoundSubContext[]; rounds: RoundRow[] }>;
  /** 비어 있는 사람의 몫 표시만 적는다 (한 번 적히면 고정). 돌려주는 것은 적은 뒤 DB에 있는 값이다 (다른 요청이 먼저 적었을 수 있다). */
  markHumanParts(rows: { sentenceId: number; isHumanPart: boolean }[]): Promise<Map<number, boolean>>;
  /** 회차 한 줄. 같은 회차를 다른 요청이 먼저 넣었거나 단계 규칙에 막혔으면 "duplicate". 인용 문장(sentenceId) 또는 공통 질문(sampleId) 하나. */
  insertRound(row: { attemptId: number; round: number; answerId: number; kind: FollowupKind; body: string; sentenceId: number | null; sampleId: number | null }): Promise<"ok" | "duplicate">;
  /** 회차를 낸다. 이미 냈으면 "duplicate", 확인 질문 중이 아니면 "wrong_stage". */
  submitRound(roundId: number): Promise<"ok" | "duplicate" | "wrong_stage">;
  /** 확인 질문 시작 (followup_started_at, 비어 있을 때만 적는다). */
  startFollowup(attemptId: number): Promise<void>;
};

export type PrepareDeps = {
  repo: FollowupRepo;
  generate: (input: FollowupRoundInput, scope: AiCallScope) => Promise<FollowupRoundResult>;
  prompts: FollowupRoundPrompts;
  /** 답안 문장 나누기를 마저 한다 (submit-core.splitIntoSentences). */
  splitAnswers: () => Promise<void>;
  /** 확인 질문을 끝낸다 (submit-core.submitFollowupCore, 시작 시각이 적힌 세션으로). */
  finish: () => Promise<void>;
  now: () => Date;
};

export type PrepareResult = { ok: true; ready: boolean } | { ok: false; reason: "wrong_stage" };

/** 회차 하나를 정한 결과: 낼 질문, 더 물을 것이 없음, 아직 못 정함(생성 실패 + 공통 질문 없음 → 다시 부른다). */
type Plan =
  | { kind: "question"; answerId: number; questionKind: FollowupKind; body: string; sentenceId: number | null; sampleId: number | null }
  | { kind: "none" }
  | { kind: "pending" };

export async function prepareFollowupCore(session: StudentSession, deps: PrepareDeps): Promise<PrepareResult> {
  if (session.status === "translation_check" || session.status === "completed") return { ok: true, ready: true };
  if (session.status !== "followup" || session.language === null) return { ok: false, reason: "wrong_stage" };

  // ①
  await deps.splitAnswers();
  const ctx = await deps.repo.loadRoundContext(session.attemptId, session.examId, session.language);
  const rounds = [...ctx.rounds].sort((a, b) => a.round - b.round);
  if (isLegacyFollowup(session, rounds.length)) {
    await deps.finish();
    return { ok: true, ready: true };
  }

  // ②
  const open = openRound(rounds);
  if (open) {
    if (!isPastDeadline(deps.now(), followupRoundDeadline(open.createdAt), DEADLINE_GRACE_SECONDS)) return { ok: true, ready: true };
    await deps.repo.submitRound(open.id); // "duplicate"면 다른 요청이 먼저 냈다
    open.submitted = true;
  }

  // ③
  if (rounds.length >= FOLLOWUP_ROUNDS) {
    await deps.finish();
    return { ok: true, ready: true };
  }

  // ④ ⑤
  const round = rounds.length + 1;
  const plan = await planRound(session, ctx, rounds, round, deps);
  if (plan.kind === "pending") return { ok: true, ready: false };
  if (plan.kind === "none") {
    await deps.repo.startFollowup(session.attemptId);
    await deps.finish();
    return { ok: true, ready: true };
  }
  await deps.repo.insertRound({
    attemptId: session.attemptId,
    round,
    answerId: plan.answerId,
    kind: plan.questionKind,
    body: plan.body,
    sentenceId: plan.sentenceId,
    sampleId: plan.sampleId,
  }); // "duplicate"여도 이 회차에는 질문이 있다
  if (round === 1) await deps.repo.startFollowup(session.attemptId);
  return { ok: true, ready: true };
}

/** 소문항 순서(문항 → 소문항)로 번호를 붙이고, 답안 문장은 시험 전체에서 이어 붙인 번호를 준다. */
export function numberSubs(subs: readonly RoundSubContext[]) {
  const ordered = [...subs].sort((a, b) => a.questionPosition - b.questionPosition || a.position - b.position || a.subquestionId - b.subquestionId);
  let next = 1;
  const sentenceNo = new Map<number, number>();
  const numbered = ordered.map((s, i) => {
    const sentences = [...s.sentences].sort((a, b) => a.position - b.position).map((x) => {
      const no = next++;
      sentenceNo.set(x.id, no);
      return { ...x, no };
    });
    return { sub: s, no: i + 1, sentences };
  });
  return { numbered, sentenceNo };
}

async function planRound(
  session: StudentSession,
  ctx: { rules: Record<Bundle, BundleRules>; subs: RoundSubContext[] },
  previous: readonly RoundRow[],
  round: number,
  deps: PrepareDeps,
): Promise<Plan> {
  const { numbered, sentenceNo } = numberSubs(ctx.subs);
  const subNoOfAnswer = new Map(numbered.map((n) => [n.sub.answerId, n.no]));

  // 공통 질문: 앞 회차에서 쓰지 않은 것, AI를 켠 소문항 먼저 (시험 순서)
  const commonRound = (retry: boolean): Plan => {
    const used = new Set(previous.flatMap((r) => (r.sampleId === null ? [] : [r.sampleId])));
    const order = [...numbered.filter((n) => aiEnabled(n.sub.bundle)), ...numbered.filter((n) => !aiEnabled(n.sub.bundle))];
    for (const n of order) {
      const c = n.sub.commons.find((x) => !used.has(x.sampleId));
      if (c) return { kind: "question", answerId: n.sub.answerId, questionKind: c.kind, body: c.body, sentenceId: null, sampleId: c.sampleId };
    }
    return retry ? { kind: "pending" } : { kind: "none" };
  };

  if (numbered.every((n) => n.sentences.length === 0)) return commonRound(false);

  const subquestions: RoundSubquestion[] = numbered.map((n) => {
    const rule = n.sub.bundle ? ctx.rules[n.sub.bundle] : undefined;
    return {
      no: n.no,
      questionPosition: n.sub.questionPosition,
      bundle: n.sub.bundle,
      kinds: rule?.followup_kinds ?? ["reason"],
      humanPart: aiEnabled(n.sub.bundle) ? (rule?.forbidden ?? []) : [],
      passage: n.sub.passage,
      prompt: n.sub.prompt,
      rubric: n.sub.rubric,
      sentences: n.sentences.map((x) => ({ no: x.no, body: x.body, isHumanPart: x.isHumanPart })),
      aiTurns: n.sub.aiTurns,
    };
  });
  const prev: PreviousRound[] = previous.map((r) => ({
    round: r.round,
    quoteNo: r.sentenceId === null ? null : (sentenceNo.get(r.sentenceId) ?? null),
    subquestionNo: subNoOfAnswer.get(r.answerId) ?? 0,
    kind: r.kind,
    question: r.body,
    reply: r.reply,
  }));

  const result = await deps.generate(
    { prompts: deps.prompts, round, language: session.language!, subquestions, previous: prev },
    { purpose: "followup_question", examId: session.examId, attemptId: session.attemptId },
  );
  if (result.outcome === "failed") return commonRound(true);

  const byNo = new Map(numbered.flatMap((n) => n.sentences.map((x) => [x.no, { sub: n.sub, sentence: x }] as const)));
  const unmarked = result.marks
    .map((m) => ({ found: byNo.get(m.no)!, isHumanPart: m.isHumanPart }))
    .filter((m) => m.found.sentence.isHumanPart === null)
    .map((m) => ({ sentenceId: m.found.sentence.id, isHumanPart: m.isHumanPart }));
  const stored = unmarked.length > 0 ? await deps.repo.markHumanParts(unmarked) : new Map<number, boolean>();
  if (result.outcome === "no_quote") return commonRound(false);

  // 인용 문장은 DB에 적힌 표시로도 사람의 몫이어야 한다 (같은 순간 다른 요청이 다르게 적었으면 공통 질문으로)
  const quote = byNo.get(result.quoteNo)!;
  if ((stored.get(quote.sentence.id) ?? quote.sentence.isHumanPart) !== true) return commonRound(false);
  return { kind: "question", answerId: quote.sub.answerId, questionKind: result.kind, body: result.question, sentenceId: quote.sentence.id, sampleId: null };
}

// ---------- 확인 답 자동 저장·회차 내기 ----------

export type FollowupWriteRepo = {
  /** 이 응시의 그 회차와 가장 최근 확인 답, 그 회차가 가장 최근 회차인지. 없으면 null. */
  findRound(attemptId: number, round: number): Promise<{ roundId: number; answerId: number; createdAt: Date; submitted: boolean; latest: boolean; latestBody: string | null } | null>;
  /** 확인 답변 줄 하나 쌓기 (그 회차의 줄). DB가 마감·단계로 막으면 그 이유. */
  insertFollowupRevision(answerId: number, roundId: number, body: string, pasted: boolean): Promise<"ok" | "past_deadline" | "wrong_stage">;
  submitRound(roundId: number): Promise<"ok" | "duplicate" | "wrong_stage">;
};

const isRound = (n: unknown): n is number => isPositiveInt(n) && n <= FOLLOWUP_ROUNDS;

/** 확인 답 자동 저장 (글 전체 한 줄 쌓기). 지금 열린 회차에만, 그 회차 질문 시각 + 5분 + 15초까지 받는다 (DB도 막는다). */
export async function saveFollowupAnswerCore(
  session: StudentSession,
  input: { round: number; body: string; pasted: boolean },
  now: Date,
  repo: FollowupWriteRepo,
): Promise<WriteResult> {
  if (
    !input ||
    typeof input !== "object" ||
    !isRound(input.round) ||
    typeof input.body !== "string" ||
    typeof input.pasted !== "boolean" ||
    input.body.length > MAX_FOLLOWUP_CHARS
  ) {
    return { ok: false, reason: "invalid_input" };
  }
  if (session.status !== "followup") return { ok: false, reason: "wrong_stage" };

  const r = await repo.findRound(session.attemptId, input.round);
  if (!r || !r.latest) return { ok: false, reason: "wrong_stage" };
  if (r.submitted || isPastDeadline(now, followupRoundDeadline(r.createdAt), DEADLINE_GRACE_SECONDS)) return { ok: false, reason: "past_deadline" };
  if (!input.pasted && input.body === (r.latestBody ?? "")) return { ok: true };

  const result = await repo.insertFollowupRevision(r.answerId, r.roundId, input.body, input.pasted);
  return result === "ok" ? { ok: true } : { ok: false, reason: result };
}

/**
 * 회차 내기: [이 답 내기](button) 또는 화면 타이머가 0이 되어 보낸 것(timeup). timeup은 서버 시각으로 5분 + 15초가 지났을 때만 낸다
 * (마감 전이면 wrong_stage: 화면이 남은 시간을 다시 받는다. 여유 안이면 in_grace: 늦게 온 마지막 저장을 받으려고 잠시 뒤 다시).
 * 마지막 회차(3회차)를 내면 확인 질문을 끝낸다 (finish). 두 번 보내도 한 번만 낸다.
 */
export async function submitFollowupRoundCore(
  session: StudentSession,
  input: { round: number; mode: "button" | "timeup" },
  now: Date,
  repo: FollowupWriteRepo,
  finish: () => Promise<WriteResult>,
): Promise<WriteResult> {
  if (!input || typeof input !== "object" || !isRound(input.round) || (input.mode !== "button" && input.mode !== "timeup")) {
    return { ok: false, reason: "invalid_input" };
  }
  if (session.status === "translation_check" || session.status === "completed") return { ok: true };
  if (session.status !== "followup") return { ok: false, reason: "wrong_stage" };

  const r = await repo.findRound(session.attemptId, input.round);
  if (!r) return { ok: false, reason: "wrong_stage" };
  if (!r.submitted) {
    if (input.mode === "timeup") {
      const deadline = followupRoundDeadline(r.createdAt);
      if (now < deadline) return { ok: false, reason: "wrong_stage" };
      if (!isPastDeadline(now, deadline, DEADLINE_GRACE_SECONDS)) return { ok: false, reason: "in_grace" };
    }
    if ((await repo.submitRound(r.roundId)) === "wrong_stage") return { ok: false, reason: "wrong_stage" };
  }
  if (input.round >= FOLLOWUP_ROUNDS) return finish();
  return { ok: true };
}
