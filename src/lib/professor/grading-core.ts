// 점수 넣기와 채점 시간. next/*·server-only에 기대지 않는다.
// DB는 GradingRepo로 받는다: 앱은 write/grading.ts(확인은 교수 로그인 정보, 쓰기는 서버 열쇠), 테스트는 가짜.
//
// - 점수는 시험이 "채점 중"이고 응시가 "완료"일 때만 넣는다 (채점 중에 바꿀 수 있는 것은 점수·메모).
// - 넣을 때마다 한 줄 쌓는다. 가장 최근 줄이 지금 점수, 앞 줄이 이전 값과 바꾼 시각이다.
// - 점수 범위는 0 ~ 그 소문항 채점 기준 배점의 합, 소수 한 자리까지 (DB 칸이 numeric(5,1)).
// - 채점 시간은 응시 한 장마다: 답안지를 열면 시작, 그 응시의 소문항에 점수가 다 들어간 순간 끝. 다시 열면 새 기록이 생긴다
//   (점수가 이미 다 찬 답안지는 열지 않는다).
// - 채점(채점 기록 열기·점수 넣기)은 그 시험의 완료된 응시가 모두 "하이라이트 준비됨"일 때만 한다 (보안 점검 중요 7).
//   준비됨 = 응시의 답안 칸마다 highlight_runs가 있거나, 교수가 "하이라이트 없이 채점"으로 뺀 응시.
//   답안지를 먼저 열면 채점 기록이 생겨 하이라이트 쓰기(save_answer_highlights)가 영영 막힌다.
//   다 준비되기 전 답안지는 원문만 읽기로 보인다 (원문은 바로 보여 준다).
import type { AttemptStatus, ExamStatus } from "../db-enums";
import { isPositiveInt } from "../ids";
import { SETUP_LIMITS } from "./setup-core";

export type GradingWriteResult = { ok: true } | { ok: false; reason: "not_found" | "conflict" | "invalid" | "highlights_pending" };

export const MAX_SCORE_MEMO = 2_000;

export function canGrade(examStatus: ExamStatus, attemptStatus: AttemptStatus): boolean {
  return examStatus === "grading" && attemptStatus === "completed";
}

/** 점수·메모 읽기. 메모는 앞뒤 공백을 지우고, 비면 null. 맞지 않으면 null. */
export function parseScoreInput(input: { points: number; memo: string }, maxPoints: number): { points: number; memo: string | null } | null {
  if (!input || typeof input !== "object") return null;
  const { points, memo } = input;
  if (typeof points !== "number" || !Number.isFinite(points) || points < 0 || points > maxPoints) return null;
  if (Math.abs(points * 10 - Math.round(points * 10)) > 1e-9) return null;
  if (typeof memo !== "string" || memo.length > MAX_SCORE_MEMO) return null;
  const m = memo.trim();
  return { points: Math.round(points * 10) / 10, memo: m === "" ? null : m };
}

/**
 * 점수 칸에 친 글을 점수로: 앞뒤 공백을 지우고, 비면 null. 숫자 모양(12, 7.5, .5)이 아니면 NaN ("1e1"·"0x5"는 받지 않는다).
 * 범위·소수 한 자리는 parseScoreInput이 본다.
 */
export function parsePointsText(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  return /^(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : Number.NaN;
}

/**
 * 점수 칸이 지금 점수와 달라졌는지. 점수는 숫자 값으로("5.0"·" 5"는 5와 같다), 메모는 앞뒤 공백을 지우고 비교한다.
 * 점수는 쌓기만 하는 기록이라 같은 값을 한 줄 더 쌓지 않으려는 것이다. 지금 점수가 있는데 비우면 달라진 것이다 (저장은 막힌다).
 */
export function scoreChanged(draft: { points: string; memo: string }, current: { points: number; memo: string | null } | null): boolean {
  const points = parsePointsText(draft.points);
  const memo = draft.memo.trim();
  if (!current) return points !== null || memo !== "";
  return points !== current.points || memo !== (current.memo ?? "").trim();
}

/** 하이라이트 준비 한 줄: 완료인지, 하이라이트 없이 채점으로 뺐는지, 답안 칸마다 highlight_runs가 있는지. */
export type ReadyRow = { completed: boolean; excluded: boolean; made: boolean };

/** 응시 줄(DB 모양)에서 ReadyRow. 답안지(read)와 채점(write)이 같이 쓴다. */
export function readyRow(a: { status: AttemptStatus; highlights_excluded_at: string | null; answers: readonly { highlight_runs: unknown }[] }): ReadyRow {
  // highlight_runs는 답안 칸과 1:1이라 줄 하나 또는 null로 온다. 배열로 와도 비어 있으면 안 만든 것으로 본다.
  const made = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined);
  return { completed: a.status === "completed", excluded: a.highlights_excluded_at !== null, made: a.answers.every((w) => made(w.highlight_runs)) };
}

export function attemptReady(r: ReadyRow): boolean {
  return r.excluded || r.made;
}

/** 준비 안 된 완료 응시 수. 0이면 채점을 시작할 수 있다. */
export function pendingCount(rows: readonly ReadyRow[]): number {
  return rows.filter((r) => r.completed && !attemptReady(r)).length;
}

export type GradableAnswer = { answerId: number; attemptId: number; examId: number; examStatus: ExamStatus; attemptStatus: AttemptStatus; maxPoints: number };

export type GradingRepo = {
  /** 교수의 로그인 정보로 보이는 답안 칸들(한 번에 읽는다)과 그 응시·시험 상태, 소문항 배점 합. 안 보이는 칸은 빠진다. */
  findAnswers(answerIds: readonly number[]): Promise<GradableAnswer[]>;
  /** 점수 한 줄 넣기. 확인과 넣기 사이에 [채점 완료]로 넘어가 DB가 막았으면 "conflict" (scores_stage). */
  insertScore(row: { answerId: number; points: number; memo: string | null }): Promise<"ok" | "conflict">;
  /** 그 응시의 답안 칸마다 점수가 한 줄 이상 있는지. */
  allScored(attemptId: number): Promise<boolean>;
  /** 교수의 로그인 정보로 보이는 채점 기록. 안 보이면 null. */
  findSession(sessionId: number): Promise<{ attemptId: number; ended: boolean } | null>;
  /** 끝 시각 적기 (비어 있을 때만, 한 번 적으면 고정). */
  endSession(sessionId: number): Promise<void>;
  findAttempt(attemptId: number): Promise<{ examId: number; examStatus: ExamStatus; attemptStatus: AttemptStatus } | null>;
  /** 그 시험의 응시마다 ReadyRow (교수의 로그인 정보로). */
  listReady(examId: number): Promise<ReadyRow[]>;
  /** 채점 기록 하나 열기 (시작 시각은 DB 시각). 번호를 돌려준다. */
  insertSession(attemptId: number): Promise<number>;
};

/** 한 번에 넣는 점수 칸 수의 상한: 시험 한 장의 소문항 수 상한 (문항 수 × 문항당 소문항 수, setup-core). */
export const MAX_SCORE_BATCH = SETUP_LIMITS.questions * SETUP_LIMITS.subquestionsPerQuestion;

export type ScoreItemInput = { answerId: number; points: number; memo: string };
export type ScoreBatchInput = { items: ScoreItemInput[]; workSessionId?: number };

/**
 * 여러 칸 저장의 겉모양 읽기: 칸 1 ~ MAX_SCORE_BATCH개, 답안 칸 번호는 양의 정수이고 겹치지 않는다. 채점 기록 번호는 없거나 양의 정수.
 * 점수 범위·메모는 칸마다 배점을 알아야 해서 parseScoreInput이 따로 본다. 맞지 않으면 null.
 */
export function parseScoreBatch(input: unknown): ScoreBatchInput | null {
  if (!input || typeof input !== "object") return null;
  const { items, workSessionId } = input as { items?: unknown; workSessionId?: unknown };
  if (workSessionId !== undefined && !isPositiveInt(workSessionId)) return null;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_SCORE_BATCH) return null;
  const seen = new Set<number>();
  const out: ScoreItemInput[] = [];
  for (const it of items) {
    if (!it || typeof it !== "object") return null;
    const { answerId, points, memo } = it as { answerId?: unknown; points?: unknown; memo?: unknown };
    if (!isPositiveInt(answerId) || seen.has(answerId)) return null;
    seen.add(answerId);
    out.push({ answerId, points: points as number, memo: memo as string });
  }
  return workSessionId === undefined ? { items: out } : { items: out, workSessionId };
}

/** 저장한 뒤 갈 곳: 다음 응시의 답안지 또는 학생 목록. 경로는 서버가 만든다. */
export type ScoreNext = { kind: "attempt"; attemptId: number } | { kind: "roster" };

/** 갈 곳 읽기. 없으면 null, 모양이 맞지 않으면 "invalid". */
export function parseScoreNext(v: unknown): ScoreNext | null | "invalid" {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object") return "invalid";
  const { kind, attemptId } = v as { kind?: unknown; attemptId?: unknown };
  if (kind === "roster") return { kind: "roster" };
  if (kind === "attempt" && isPositiveInt(attemptId)) return { kind: "attempt", attemptId };
  return "invalid";
}

/** 갈 곳의 경로 (서버가 만든다). */
export function scoreNextPath(examId: number, next: ScoreNext): string {
  return next.kind === "roster" ? `/prof/exams/${examId}` : `/prof/exams/${examId}/attempts/${next.attemptId}`;
}

export type ScoreItemFailure = "not_found" | "conflict" | "invalid" | "highlights_pending" | "error";
/** 칸마다 결과 (답안 칸 번호로 묶는다). */
export type ScoreItemResult = { answerId: number; ok: true } | { answerId: number; ok: false; reason: ScoreItemFailure };
/**
 * 여러 칸 저장의 결과. 모두 넣었으면 ok (examId는 다음 화면 경로용). 하나라도 못 넣었으면 some_failed (넣은 칸은 넣은 대로 남는다).
 * 요청 모양이 틀렸거나 여러 응시의 칸이 섞였으면 bad_request (아무것도 넣지 않는다. 칸의 점수 범위 오류 invalid와 가른다: 화면은 일반 저장 실패로 알린다).
 */
export type SaveScoresResult =
  | { ok: true; examId: number; results: ScoreItemResult[] }
  | { ok: false; reason: "some_failed"; results: ScoreItemResult[] }
  | { ok: false; reason: "bad_request" };

/**
 * 한 응시의 여러 칸에 점수 넣기 (답안지의 점수 칸 [저장]). 확인은 한꺼번에: 답안 칸 읽기 한 번, 하이라이트 준비 한 번.
 * 칸마다 같은 검사(보이는 칸, 채점 중·응시 완료, 범위·소수 한 자리·메모 길이, 하이라이트 준비)를 하고, 통과한 칸만 차례로 넣는다.
 * 한 칸이 실패(예외 포함)해도 앞서 넣은 칸은 그대로 성공으로 돌려준다.
 * workSessionId를 주면 넣은 뒤 한 번: 그 응시의 답안 칸마다(예전 점수 포함) 점수가 있으면 채점 기록을 끝낸다.
 */
export async function saveScoresCore(input: unknown, repo: GradingRepo): Promise<SaveScoresResult> {
  const batch = parseScoreBatch(input);
  if (!batch) return { ok: false, reason: "bad_request" };

  const found = new Map((await repo.findAnswers(batch.items.map((i) => i.answerId))).map((a) => [a.answerId, a]));
  const attempts = new Set([...found.values()].map((a) => a.attemptId));
  if (attempts.size > 1) return { ok: false, reason: "bad_request" };

  const results = new Map<number, ScoreItemResult>();
  const toInsert: { answer: GradableAnswer; score: { points: number; memo: string | null } }[] = [];
  for (const item of batch.items) {
    const answer = found.get(item.answerId);
    const fail = (reason: ScoreItemFailure) => results.set(item.answerId, { answerId: item.answerId, ok: false, reason });
    if (!answer) fail("not_found");
    else if (!canGrade(answer.examStatus, answer.attemptStatus)) fail("conflict");
    else {
      const score = parseScoreInput(item, answer.maxPoints);
      if (!score) fail("invalid");
      else toInsert.push({ answer, score });
    }
  }

  if (toInsert.length > 0 && pendingCount(await repo.listReady(toInsert[0].answer.examId)) > 0) {
    for (const { answer } of toInsert) results.set(answer.answerId, { answerId: answer.answerId, ok: false, reason: "highlights_pending" });
    toInsert.length = 0;
  }

  let inserted = 0;
  for (const { answer, score } of toInsert) {
    try {
      const r = await repo.insertScore({ answerId: answer.answerId, ...score });
      results.set(answer.answerId, r === "ok" ? { answerId: answer.answerId, ok: true } : { answerId: answer.answerId, ok: false, reason: "conflict" });
      if (r === "ok") inserted += 1;
    } catch (e) {
      console.error("grading: could not insert score", answer.answerId, e);
      results.set(answer.answerId, { answerId: answer.answerId, ok: false, reason: "error" });
    }
  }

  const attemptId = toInsert[0]?.answer.attemptId;
  if (inserted > 0 && attemptId !== undefined && batch.workSessionId !== undefined) {
    // 점수는 이미 쌓였다. 채점 시간 끝내기가 실패해도 저장은 성공으로 돌려준다.
    try {
      const session = await repo.findSession(batch.workSessionId);
      if (session && session.attemptId === attemptId && !session.ended && (await repo.allScored(attemptId))) {
        await repo.endSession(batch.workSessionId);
      }
    } catch (e) {
      console.error("grading: could not end work session", batch.workSessionId, e);
    }
  }

  const list = batch.items.map((i) => results.get(i.answerId)!);
  if (list.every((r) => r.ok)) return { ok: true, examId: toInsert[0].answer.examId, results: list };
  return { ok: false, reason: "some_failed", results: list };
}

/** 답안지를 열었을 때: 채점 기록 하나 열기. 채점할 수 없는 응시면 열지 않는다. */
export async function startGradingCore(
  input: { attemptId: number },
  repo: GradingRepo,
): Promise<{ ok: true; workSessionId: number } | { ok: false; reason: "not_found" | "conflict" | "invalid" | "highlights_pending" }> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.attemptId)) return { ok: false, reason: "invalid" };
  const attempt = await repo.findAttempt(input.attemptId);
  if (!attempt) return { ok: false, reason: "not_found" };
  if (!canGrade(attempt.examStatus, attempt.attemptStatus)) return { ok: false, reason: "conflict" };
  // 하이라이트가 다 준비되기 전에는 채점 기록을 열지 않는다 (열면 하이라이트 쓰기가 막힌다).
  if (pendingCount(await repo.listReady(attempt.examId)) > 0) return { ok: false, reason: "highlights_pending" };
  // 점수가 다 찬 답안지는 보기만 해도 열면 끝나지 않는 기록이 쌓인다 (지울 수 없는 표). 다 찼으면 열지 않는다.
  if (await repo.allScored(input.attemptId)) return { ok: false, reason: "conflict" };
  return { ok: true, workSessionId: await repo.insertSession(input.attemptId) };
}
