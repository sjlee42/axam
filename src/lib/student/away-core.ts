// 창 벗어남 기록 (2번 지시서 2절): 응시 중·확인 질문 중에 학생이 다른 탭·앱으로 나간 시각과 돌아온 시각.
// 판정이 아니라 기록이다. 기록이 실패해도 응시는 막지 않는다 (화면이 결과를 보지 않는다).
// 시각은 서버 시각(DB created_at)이다. 줄 하나가 사건 하나(나감·돌아옴)이고 짝은 교수 화면이 읽을 때 맞춘다.
// 받는 조건(그 단계의 응시, 그 시험의 소문항, 응시마다 500줄)은 DB 트리거(away_events)가 한 번 더 지킨다.
import type { StudentSession } from "./session-core";

export type AwayKind = "leave" | "return";
export const AWAY_KINDS: readonly AwayKind[] = ["leave", "return"];

export type AwayResult = { ok: true } | { ok: false; reason: "invalid_input" | "wrong_stage" | "refused" };

export type AwayRow = {
  attemptId: number;
  kind: AwayKind;
  stage: "in_progress" | "followup";
  subquestionId: number | null;
  followupRound: number | null;
};

export type AwayRepo = {
  /** DB가 받지 않으면(소문항·상한 "refused", 단계 "wrong_stage"). 그 밖의 오류는 던진다. */
  insertAwayEvent(row: AwayRow): Promise<"ok" | "refused" | "wrong_stage">;
};

const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

/** 화면이 보낸 기록 하나. 응시 중이면 쓰던 소문항, 확인 질문 중이면 그 회차를 함께 적는다 (다른 쪽은 버린다). */
export async function recordAwayCore(session: StudentSession, input: unknown, repo: AwayRepo): Promise<AwayResult> {
  if (!input || typeof input !== "object") return { ok: false, reason: "invalid_input" };
  const { kind, subquestionId, round } = input as { kind?: unknown; subquestionId?: unknown; round?: unknown };
  if (typeof kind !== "string" || !(AWAY_KINDS as readonly string[]).includes(kind)) return { ok: false, reason: "invalid_input" };
  if (subquestionId != null && !isId(subquestionId)) return { ok: false, reason: "invalid_input" };
  if (round != null && !(isId(round) && round <= 3)) return { ok: false, reason: "invalid_input" };
  if (session.status !== "in_progress" && session.status !== "followup") return { ok: false, reason: "wrong_stage" };

  const inProgress = session.status === "in_progress";
  const result = await repo.insertAwayEvent({
    attemptId: session.attemptId,
    kind: kind as AwayKind,
    stage: session.status,
    subquestionId: inProgress ? ((subquestionId as number | null | undefined) ?? null) : null,
    followupRound: inProgress ? null : ((round as number | null | undefined) ?? null),
  });
  return result === "ok" ? { ok: true } : { ok: false, reason: result };
}
