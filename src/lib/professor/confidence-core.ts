// 확신 전·후 (구현순서 C-5 2, PRD 8절 "교수 판단 변화", FRD 12절 채점 기록). next/*·server-only에 기대지 않는다.
//
// 교수가 답안만 보고 "이 학생이 사람의 몫을 직접 했다는 확신(1~5)"을 먼저 적고, 단서(AI 대화·확인 질문과 답변,
// 뒤에 붙을 하이라이트·확인 답 일치)를 연 뒤 다시 적는다. 발표 장면 ③(답안만 볼 때와 단서까지 볼 때의 교수 판단)을 재는 값이다.
//
// - 순서는 서버가 강제한다: 채점할 수 있는 답안지에서 "전"을 적기 전에는 단서를 화면으로 보내지 않는다 (가리기만 하면 이미 읽힌다).
// - 확신은 응시마다 한 쌍이다 (DB: 전을 적은 채점 기록은 응시마다 하나, 후는 그 줄에만, 한 번 적으면 고정).
//   "전"은 그 응시의 가장 최근 채점 기록 줄에 적는다. 답안지를 열 때마다 줄이 생기므로 지금 연 줄이다.
//   점수를 다 넣어 새 줄이 열리지 않았어도 앞서 열린 줄(끝났어도)에 적을 수 있다 (비어 있는 칸은 한 번 채울 수 있다).
// - 채점할 수 없는 답안지(채점 중이 아니거나 응시가 완료가 아님)는 확신을 받지 않고, 단서를 그대로 보여 준다.
//   채점 완료 뒤에 확신 없이 단서가 영영 가려지면 안 된다.
import type { Database } from "../supabase/database.types";
import { canGrade } from "./grading-core";
import { isPositiveInt } from "../ids";

type ExamStatus = Database["public"]["Enums"]["exam_status"];
type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

export type Confidence = { before: number | null; after: number | null };
export type ConfidencePhase = "before" | "after";

export const CONFIDENCE_SCALE = [1, 2, 3, 4, 5] as const;

type SessionRow = { stage: string; confidence_before: number | null; confidence_after: number | null };

/** 응시의 채점 기록 줄들에서 확신을 적은 줄 ("전"을 적은 줄은 응시마다 하나, DB 규칙). 읽기·쓰기가 모두 이것으로 고른다. */
export function confidenceRow<T extends SessionRow>(sessions: readonly T[]): T | undefined {
  return sessions.find((w) => w.stage === "grading" && w.confidence_before !== null);
}

/** 확신 한 쌍 (confidenceRow). 없으면 둘 다 null. */
export function confidenceFromSessions(sessions: readonly SessionRow[]): Confidence {
  const row = confidenceRow(sessions);
  return { before: row?.confidence_before ?? null, after: row?.confidence_after ?? null };
}

/** 단서를 보여 줄지. 채점할 수 있는 답안지에서는 "전"을 적은 뒤에만. */
export function cluesOpen(examStatus: ExamStatus, attemptStatus: AttemptStatus, confidence: Confidence): boolean {
  return !canGrade(examStatus, attemptStatus) || confidence.before !== null;
}

/** 지금 받을 확신. 받을 것이 없으면 null. */
export function nextPhase(examStatus: ExamStatus, attemptStatus: AttemptStatus, confidence: Confidence): ConfidencePhase | null {
  if (!canGrade(examStatus, attemptStatus)) return null;
  if (confidence.before === null) return "before";
  if (confidence.after === null) return "after";
  return null;
}

export type ConfidenceResult = { ok: true } | { ok: false; reason: "invalid" | "not_found" | "conflict" | "before_first" };

export type ConfidenceRepo = {
  /** 교수의 로그인 정보로 보이는 응시의 시험·응시 상태. 안 보이면 null. */
  findAttempt(attemptId: number): Promise<{ examStatus: ExamStatus; attemptStatus: AttemptStatus } | null>;
  /** 그 응시의 채점 기록 중 "전"을 적은 줄 (교수의 로그인 정보로). 없으면 null. */
  findConfidenceRow(attemptId: number): Promise<{ sessionId: number; before: number; after: number | null } | null>;
  /** 그 응시의 가장 최근 채점 기록 줄 번호 (교수의 로그인 정보로). 없으면 null. */
  latestSession(attemptId: number): Promise<number | null>;
  /** 비어 있을 때만 적는다. 다른 요청이 먼저 적었으면(같은 응시의 다른 줄 포함) false. */
  setBefore(sessionId: number, value: number): Promise<boolean>;
  setAfter(sessionId: number, value: number): Promise<boolean>;
};

const isScale = (v: unknown): v is number => typeof v === "number" && (CONFIDENCE_SCALE as readonly number[]).includes(v);

export async function recordConfidenceCore(input: { attemptId: unknown; phase: unknown; value: unknown }, repo: ConfidenceRepo): Promise<ConfidenceResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.attemptId) || !isScale(input.value)) return { ok: false, reason: "invalid" };
  if (input.phase !== "before" && input.phase !== "after") return { ok: false, reason: "invalid" };
  const { attemptId, value } = input;

  const attempt = await repo.findAttempt(attemptId);
  if (!attempt) return { ok: false, reason: "not_found" };
  if (!canGrade(attempt.examStatus, attempt.attemptStatus)) return { ok: false, reason: "conflict" };

  const row = await repo.findConfidenceRow(attemptId);
  if (input.phase === "before") {
    if (row) return { ok: false, reason: "conflict" };
    const sessionId = await repo.latestSession(attemptId);
    // 답안지를 열면 채점 기록이 생긴다. 없으면 이 화면을 거치지 않은 요청이다.
    if (sessionId === null) return { ok: false, reason: "conflict" };
    return (await repo.setBefore(sessionId, value)) ? { ok: true } : { ok: false, reason: "conflict" };
  }
  if (!row) return { ok: false, reason: "before_first" };
  if (row.after !== null) return { ok: false, reason: "conflict" };
  return (await repo.setAfter(row.sessionId, value)) ? { ok: true } : { ok: false, reason: "conflict" };
}
