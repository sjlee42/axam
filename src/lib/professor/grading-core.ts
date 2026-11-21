// 점수 넣기와 채점 시간 (구현순서 C-5 1, FRD 9절 "점수 입력"·"시간 기록"). next/*·server-only에 기대지 않는다.
// DB는 GradingRepo로 받는다: 앱은 write/grading.ts(확인은 교수 로그인 정보, 쓰기는 서버 열쇠, 서버 규칙 4), 테스트는 가짜.
//
// - 점수는 시험이 "채점 중"이고 응시가 "완료"일 때만 넣는다 (FRD 3절: 채점 중에 바꿀 수 있는 것은 점수·메모).
// - 넣을 때마다 한 줄 쌓는다. 가장 최근 줄이 지금 점수, 앞 줄이 이전 값과 바꾼 시각이다.
// - 점수 범위는 0 ~ 그 소문항 채점 기준 배점의 합, 소수 한 자리까지 (DB 칸이 numeric(5,1)).
// - 채점 시간은 응시 한 장마다: 답안지를 열면 시작, 그 응시의 소문항에 점수가 다 들어간 순간 끝. 다시 열면 새 기록이 생긴다
//   (점수가 이미 다 찬 답안지는 열지 않는다).
// - 채점(채점 기록 열기·점수 넣기)은 그 시험의 완료된 응시가 모두 "하이라이트 준비됨"일 때만 한다 (보안 점검 중요 7).
//   준비됨 = 응시의 답안 칸마다 highlight_runs가 있거나, 교수가 "하이라이트 없이 채점 (측정에서 제외)"로 뺀 응시.
//   답안지를 먼저 열면 채점 기록이 생겨 하이라이트 쓰기(save_answer_highlights)와 켬·끔 배정(assign_highlights)이 영영 막힌다.
//   다 준비되기 전 답안지는 원문만 읽기로 보인다 (FRD 8절: 원문은 바로 보여 준다).
import type { Database } from "../supabase/database.types";
import { isPositiveInt } from "../ids";

type ExamStatus = Database["public"]["Enums"]["exam_status"];
type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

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

/** 하이라이트 준비 한 줄: 완료인지, 측정에서 뺐는지, 답안 칸마다 highlight_runs가 있는지. */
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
  /** 교수의 로그인 정보로 보이는 답안 칸과 그 응시·시험 상태, 소문항 배점 합. 안 보이면 null. */
  findAnswer(answerId: number): Promise<GradableAnswer | null>;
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

/** 점수 넣기. workSessionId를 주면 그 응시의 점수가 다 찼을 때 채점 기록을 끝낸다. */
export async function saveScoreCore(
  input: { answerId: number; points: number; memo: string; workSessionId?: number },
  repo: GradingRepo,
): Promise<GradingWriteResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.answerId)) return { ok: false, reason: "invalid" };
  if (input.workSessionId !== undefined && !isPositiveInt(input.workSessionId)) return { ok: false, reason: "invalid" };

  const answer = await repo.findAnswer(input.answerId);
  if (!answer) return { ok: false, reason: "not_found" };
  if (!canGrade(answer.examStatus, answer.attemptStatus)) return { ok: false, reason: "conflict" };
  const score = parseScoreInput(input, answer.maxPoints);
  if (!score) return { ok: false, reason: "invalid" };
  if (pendingCount(await repo.listReady(answer.examId)) > 0) return { ok: false, reason: "highlights_pending" };

  if ((await repo.insertScore({ answerId: answer.answerId, ...score })) === "conflict") return { ok: false, reason: "conflict" };

  if (input.workSessionId !== undefined) {
    // 점수는 이미 쌓였다. 채점 시간 끝내기가 실패해도 저장은 성공으로 돌려준다 (다시 넣으면 이력 줄이 하나 더 쌓인다).
    try {
      const session = await repo.findSession(input.workSessionId);
      if (session && session.attemptId === answer.attemptId && !session.ended && (await repo.allScored(answer.attemptId))) {
        await repo.endSession(input.workSessionId);
      }
    } catch (e) {
      console.error("grading: could not end work session", input.workSessionId, e);
    }
  }
  return { ok: true };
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
  // 하이라이트가 다 준비되기 전에는 채점 기록을 열지 않는다 (열면 하이라이트 쓰기와 켬·끔 배정이 막힌다).
  if (pendingCount(await repo.listReady(attempt.examId)) > 0) return { ok: false, reason: "highlights_pending" };
  // 점수가 다 찬 답안지는 보기만 해도 열면 끝나지 않는 기록이 쌓인다 (지울 수 없는 표). 다 찼으면 열지 않는다.
  if (await repo.allScored(input.attemptId)) return { ok: false, reason: "conflict" };
  return { ok: true, workSessionId: await repo.insertSession(input.attemptId) };
}
