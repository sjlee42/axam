// 제출의 핵심 로직 (구현순서 B-3, 확인 답은 B-5). 데이터구조 "제출 처리 순서":
//   ① change_attempt_status로 응시 중 → 확인 질문 중 (이때부터 DB가 답안 줄을 받지 않는다)
//   ② 가장 최근 답안 줄을 읽어 문장으로 나누고, 그 응시의 문장을 한 번에 넣는다
//   ③ 확인 질문 만들기는 화면이 따로 부른다 (followup-core.ts. AI를 기다리므로 제출 요청에 묶지 않는다)
// 확인 질문 끝도 같은 순서다: 확인 질문 중 → (번역 확인 | 완료) → 확인 답 문장 나누기.
// 나누기에서 멈춰도 다시 부르면 이어서 끝낸다 (같은 문장 두 번 넣기는 DB가 막는다).
import type { Database } from "../supabase/database.types";
import { DEADLINE_GRACE_SECONDS, followupDeadline, isPastDeadline } from "../rules";
import { splitSentences } from "../sentences";
import type { WriteResult } from "./exam-core";
import type { StudentSession } from "./session-core";

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];
export type Actor = "student" | "system";

export type SubmitRepo = {
  changeStatus(attemptId: number, from: AttemptStatus, to: AttemptStatus, actor: Actor): Promise<boolean>;
  /** 이 응시의 답안 문장(isFollowup이면 확인 답변 문장)이 이미 들어가 있는지. */
  hasAnswerSentences(attemptId: number, isFollowup: boolean): Promise<boolean>;
  /** 답안 칸마다 가장 최근 답안 줄(isFollowup이면 확인 답변 줄). 비어 있으면 null. */
  latestBodies(attemptId: number, isFollowup: boolean): Promise<{ answerId: number; body: string | null }[]>;
  /** 문장을 한 번에 넣는다. 이미 들어가 있어 막혔으면 "duplicate". */
  insertSentences(rows: { answerId: number; isFollowup: boolean; position: number; body: string }[]): Promise<"ok" | "duplicate">;
};

/** 답안(isFollowup이면 확인 답변)을 문장으로 나눠 넣는다. 이미 들어가 있으면 아무것도 하지 않는다. */
export async function splitIntoSentences(attemptId: number, isFollowup: boolean, repo: SubmitRepo): Promise<void> {
  if (await repo.hasAnswerSentences(attemptId, isFollowup)) return;
  const rows = (await repo.latestBodies(attemptId, isFollowup)).flatMap((a) =>
    splitSentences(a.body ?? "").map((body, i) => ({ answerId: a.answerId, isFollowup, position: i + 1, body })),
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
 * 확인 답 제출 (버튼 또는 10분 끝): 상태 함수 → 확인 답변 문장 나누기.
 * 한국어 응시는 완료로, 외국어 응시는 번역 확인으로 간다 (FRD 3절). 확인 질문이 준비되기 전(10분 시작 전)에는 받지 않는다.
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
 *   * 확인 질문 시작 + 10분 + 여유가 지났는데 확인 질문 중이면 서버가 확인 답을 제출한다.
 *   * 확인 질문이 끝났는데 확인 답 문장 나누기에서 멈췄던 응시는 마저 한다.
 */
export async function catchUpSubmission(session: StudentSession, now: Date, repo: SubmitRepo): Promise<boolean> {
  if (session.status === "followup") {
    await splitIntoSentences(session.attemptId, false, repo);
    if (session.followupStartedAt === null || !isPastDeadline(now, followupDeadline(session.followupStartedAt), DEADLINE_GRACE_SECONDS)) {
      return false;
    }
    await submitFollowupCore(session, "system", repo);
    return true;
  }
  if (session.status === "translation_check" || session.status === "completed") {
    await splitIntoSentences(session.attemptId, true, repo);
    return false;
  }
  if (session.status !== "in_progress" || !isPastDeadline(now, session.deadline, DEADLINE_GRACE_SECONDS)) return false;
  await submitCore(session, "system", repo);
  return true;
}

/** 화면 타이머가 0이 되어 보낸 제출. 서버 시각으로 마감이 지났을 때만 서버(system) 제출로 처리한다. */
export async function submitOnTimeUpCore(session: StudentSession, now: Date, repo: SubmitRepo): Promise<WriteResult> {
  if (session.status === "in_progress" && session.deadline && now < session.deadline) {
    return { ok: false, reason: "wrong_stage" };
  }
  return submitCore(session, "system", repo);
}

/** 확인 질문 화면 타이머가 0이 되어 보낸 제출. 서버 시각으로 10분이 지났을 때만 서버(system) 제출로 처리한다. */
export async function submitFollowupOnTimeUpCore(session: StudentSession, now: Date, repo: SubmitRepo): Promise<WriteResult> {
  const deadline = followupDeadline(session.followupStartedAt);
  if (session.status === "followup" && deadline && now < deadline) return { ok: false, reason: "wrong_stage" };
  return submitFollowupCore(session, "system", repo);
}
