// 제출의 핵심 로직. 처리 순서:
//   ① change_attempt_status로 응시 중 → 확인 질문 중 (이때부터 DB가 답안 줄을 받지 않는다)
//   ② 가장 최근 답안 줄을 읽어 문장으로 나누고, 그 응시의 문장을 한 번에 넣는다
//   ③ 확인 질문 만들기는 화면이 따로 부른다 (followup-core.ts. AI를 기다리므로 제출 요청에 묶지 않는다)
// 확인 질문 끝도 같은 순서다: 확인 질문 중 → (번역 확인 | 완료) → 확인 답 문장 나누기.
// 나누기에서 멈춰도 다시 부르면 이어서 끝낸다 (같은 문장 두 번 넣기는 DB가 막는다).
// 확인 답은 회차마다 따로 나눈다 (11.25부터 시험 전체 3회). 같은 칸을 두 회차가 인용했으면 그 칸 안에서 회차 순으로 번호를 이어 붙인다.
import type { AttemptStatus } from "../db-enums";
import { DEADLINE_GRACE_SECONDS, FOLLOWUP_ROUNDS, followupRoundDeadline, isPastDeadline } from "../rules";
import { splitSentences } from "../sentences";
import type { WriteResult } from "./exam-core";
import { isLegacyFollowup, openRound } from "./followup-core";
import type { StudentSession } from "./session-core";

/** 상태를 바꾼 사람. 교수는 [응시 닫기]로 끝나지 않은 응시를 끝낼 때 (status-core.finishAttemptOnClose). */
export type Actor = "student" | "system" | "professor";

export type SubmitRepo = {
  changeStatus(attemptId: number, from: AttemptStatus, to: AttemptStatus, actor: Actor): Promise<boolean>;
  /** 이 응시의 답안 문장(isFollowup이면 확인 답변 문장)이 이미 들어가 있는지. */
  hasAnswerSentences(attemptId: number, isFollowup: boolean): Promise<boolean>;
  /**
   * 가장 최근 줄. 답안이면 답안 칸마다 하나(roundId null). 확인 답이면 회차마다 하나(회차 순, roundId는 그 회차),
   * 회차가 없는 예전 응시면 칸마다 하나(roundId null). 비어 있으면 body null.
   */
  latestBodies(attemptId: number, isFollowup: boolean): Promise<{ answerId: number; roundId: number | null; body: string | null }[]>;
  /** 문장을 한 번에 넣는다. 이미 들어가 있어 막혔으면 "duplicate". */
  insertSentences(rows: { answerId: number; isFollowup: boolean; roundId: number | null; position: number; body: string }[]): Promise<"ok" | "duplicate">;
  /** 이 응시의 회차 (회차 순). 예전 응시면 빈 배열. */
  followupRounds(attemptId: number): Promise<{ id: number; round: number; createdAt: Date; submitted: boolean }[]>;
  /** 회차를 낸다. 이미 냈으면 "duplicate", 확인 질문 중이 아니면 "wrong_stage". */
  submitRound(roundId: number): Promise<"ok" | "duplicate" | "wrong_stage">;
};

/** 답안(isFollowup이면 확인 답변)을 문장으로 나눠 넣는다. 이미 들어가 있으면 아무것도 하지 않는다. */
export async function splitIntoSentences(attemptId: number, isFollowup: boolean, repo: SubmitRepo): Promise<void> {
  if (await repo.hasAnswerSentences(attemptId, isFollowup)) return;
  // 칸마다 번호를 이어 붙인다 (확인 답은 회차 순으로 오므로 같은 칸의 두 회차가 1, 2, … 3, 4처럼 이어진다)
  const nextPosition = new Map<number, number>();
  const rows = (await repo.latestBodies(attemptId, isFollowup)).flatMap((a) =>
    splitSentences(a.body ?? "").map((body) => {
      const position = (nextPosition.get(a.answerId) ?? 0) + 1;
      nextPosition.set(a.answerId, position);
      return { answerId: a.answerId, isFollowup, roundId: a.roundId, position, body };
    }),
  );
  if (rows.length === 0) return; // 모든 칸이 비었다
  await repo.insertSentences(rows); // "duplicate"면 다른 요청이 먼저 끝냈다
}

export async function submitCore(session: StudentSession, actor: Actor, repo: SubmitRepo): Promise<WriteResult> {
  switch (session.status) {
    case "issued":
    case "entered":
      return { ok: false, reason: "wrong_stage" };
    case "translation_check":
    case "completed":
      return { ok: true };
    case "in_progress":
      await repo.changeStatus(session.attemptId, "in_progress", "followup", actor); // false면 이미 제출됨
      break;
    case "followup":
      break;
  }
  await splitIntoSentences(session.attemptId, false, repo);
  return { ok: true };
}

/**
 * 확인 질문 끝 (3회차를 냈을 때, 더 물을 것이 없을 때, 예전 응시를 마무리할 때): 상태 함수 → 확인 답변 문장 나누기.
 * 한국어 응시는 완료로, 외국어 응시는 번역 확인으로 간다. 확인 질문이 시작되기 전(시작 시각이 비어 있음)에는 받지 않는다.
 */
export async function submitFollowupCore(session: StudentSession, actor: Actor, repo: SubmitRepo): Promise<WriteResult> {
  switch (session.status) {
    case "issued":
    case "entered":
    case "in_progress":
      return { ok: false, reason: "wrong_stage" };
    case "followup": {
      if (session.followupStartedAt === null) return { ok: false, reason: "wrong_stage" };
      const next = session.language === "ko" ? "completed" : "translation_check";
      await repo.changeStatus(session.attemptId, "followup", next, actor); // false면 다른 요청이 먼저 끝냈다
      break;
    }
    case "translation_check":
    case "completed":
      break;
  }
  await splitIntoSentences(session.attemptId, true, repo);
  return { ok: true };
}

/**
 * 다시 들어올 때(화면을 그릴 때마다) 제출을 마저 한다. 상태가 바뀌었으면 true (세션을 다시 읽어야 한다).
 *   * 마감 + 여유가 지났는데 응시 중이면(브라우저가 꺼져 시간 끝 제출을 못 보냈으면) 서버가 제출한다.
 *   * 확인 질문 중인데 문장 나누기에서 멈췄던 응시는 나누기를 마저 한다. 확인 질문 화면에는 답안 제출 버튼이 없어 여기서밖에 못 한다.
 *   * 확인 질문 중인 회차의 5분 + 여유가 지났으면 서버가 그 회차를 낸다. 마지막 회차면 확인 질문을 끝낸다.
 *     (다음 회차는 여기서 만들지 않는다. AI를 기다리므로 화면이 준비 경로로 부른다.)
 *   * 3회를 다 냈는데 확인 질문 중이면(끝내기에서 멈췄으면) 끝낸다. 예전 흐름(회차 없음)으로 시작한 응시도 끝낸다.
 *   * 확인 질문이 끝났는데 확인 답 문장 나누기에서 멈췄던 응시는 마저 한다.
 */
export async function catchUpSubmission(session: StudentSession, now: Date, repo: SubmitRepo): Promise<boolean> {
  if (session.status === "followup") {
    await splitIntoSentences(session.attemptId, false, repo);
    const rounds = await repo.followupRounds(session.attemptId);
    if (isLegacyFollowup(session, rounds.length)) {
      await submitFollowupCore(session, "system", repo);
      return true;
    }
    const open = openRound(rounds);
    if (open && isPastDeadline(now, followupRoundDeadline(open.createdAt), DEADLINE_GRACE_SECONDS)) {
      await repo.submitRound(open.id);
      open.submitted = true;
    }
    if (rounds.length >= FOLLOWUP_ROUNDS && rounds.every((r) => r.submitted)) {
      await submitFollowupCore(session, "system", repo);
      return true;
    }
    return false;
  }
  if (session.status === "translation_check" || session.status === "completed") {
    await splitIntoSentences(session.attemptId, true, repo);
    return false;
  }
  if (session.status !== "in_progress" || !isPastDeadline(now, session.deadline, DEADLINE_GRACE_SECONDS)) return false;
  await submitCore(session, "system", repo);
  return true;
}

/**
 * 시간 끝 제출의 때 판단 (서버 시각). 마감 전이면 wrong_stage: 화면이 남은 시간을 다시 받는다 (그사이 시간 연장을 받았을 수 있다).
 * 마감 + 15초까지는 in_grace: 상태를 바꾸지 않는다. 상태를 바꾸면 DB가 그 단계의 줄을 더 받지 않아, 마감 직전에 친 글의
 * 늦게 온 저장(여유 15초가 받으려던 것)이 막힌다. 화면은 잠시 뒤 다시 보내고, 그동안 실패한 저장도 다시 보낸다.
 */
function timeUpGate(deadline: Date | null, now: Date): WriteResult | null {
  if (!deadline) return null;
  if (now < deadline) return { ok: false, reason: "wrong_stage" };
  if (!isPastDeadline(now, deadline, DEADLINE_GRACE_SECONDS)) return { ok: false, reason: "in_grace" };
  return null;
}

/** 화면 타이머가 0이 되어 보낸 제출. 서버 시각으로 마감 + 15초가 지났을 때만 서버(system) 제출로 처리한다. */
export async function submitOnTimeUpCore(session: StudentSession, now: Date, repo: SubmitRepo): Promise<WriteResult> {
  if (session.status === "in_progress") {
    const gate = timeUpGate(session.deadline, now);
    if (gate) return gate;
  }
  return submitCore(session, "system", repo);
}
