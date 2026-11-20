// 하이라이트 켬·끔 배정 (구현순서 C-5 3, FRD 9절 "나눠 채점 비교"). next/*·server-only에 기대지 않는다.
//
// 답안을 반반 나눠 반은 하이라이트를 켜고 반은 끄고 채점한다. 하이라이트가 줄인 채점 시간을 따로 보려는 것이다.
// - 배정은 시스템이 하고 기록한다 (attempts.highlights_on, 한 번 적으면 고정). 비어 있으면 배정 안 함(화면은 켬).
// - 채점 중이고 답안지를 하나도 열기 전(채점 기록·점수 없음)에 한 번만 한다. 답안이 다 들어와야 분량으로 비슷하게 나눌 수 있고,
//   배정 전 답안지는 하이라이트를 켠 채 보이므로 이미 본 답안이 '끔'으로 가면 비교가 섞인다. DB 함수 assign_highlights가 같은 조건을 다시 본다.
// - 나눠 채점 비교는 시범의 측정이라 하지 않아도 된다. 나눌 수 있는 동안 답안지는 먼저 고르게 한다(나누러 가기 / 나누지 않고 채점).
// - (FRD 제안) 두 묶음의 수준이 비슷하게: 답안 분량(제출한 글자 수 합) 순으로 세운 뒤 이웃한 둘씩 짝지어 하나는 켬, 하나는 끔.
//   어느 쪽이 켬인지는 짝마다 무작위다. 홀수면 마지막 하나도 무작위.
// - 완료된 응시만 나눈다. 입장 전·입장(시작 안 함)은 답안이 없어 채점하지 않는다.
import type { Database } from "../supabase/database.types";
import { isPositiveInt } from "../ids";

type ExamStatus = Database["public"]["Enums"]["exam_status"];
type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

export type HighlightTarget = { attemptId: number; length: number };

/** 분량 순으로 이웃한 둘씩 짝지어 켬·끔을 나눈다. random()은 [0,1). */
export function balancedSplit(targets: readonly HighlightTarget[], random: () => number): { on: number[]; off: number[] } {
  const sorted = [...targets].sort((a, b) => a.length - b.length || a.attemptId - b.attemptId);
  const on: number[] = [];
  const off: number[] = [];
  for (let i = 0; i < sorted.length; i += 2) {
    const pair = sorted.slice(i, i + 2).map((t) => t.attemptId);
    if (random() < 0.5) pair.reverse();
    if (pair.length === 2) {
      on.push(pair[0]);
      off.push(pair[1]);
    } else {
      (random() < 0.5 ? on : off).push(pair[0]);
    }
  }
  return { on, off };
}

export type AssignResult =
  | { ok: true; on: number; off: number }
  | { ok: false; reason: "invalid" | "not_found" | "not_grading" | "started" | "already" | "empty" | "conflict" };

/** 나눌 수 있는지 볼 응시 한 줄: 완료인지, 배정 값, 점수가 있는지, 답안지를 연 적이 있는지(채점 기록). */
export type SplitRow = { completed: boolean; highlightsOn: boolean | null; scored: boolean; opened: boolean };

/** 응시 줄(DB 모양)에서 SplitRow. 학생 목록·답안지(read)와 배정(write listAttempts)이 같이 쓴다. */
export function splitRow(a: { status: AttemptStatus; highlights_on: boolean | null; answers: readonly { scores: readonly unknown[] }[]; work_sessions: readonly { stage: string }[] }): SplitRow {
  return {
    completed: a.status === "completed",
    highlightsOn: a.highlights_on,
    scored: a.answers.some((w) => w.scores.length > 0),
    opened: a.work_sessions.some((w) => w.stage === "grading"),
  };
}

export type HighlightsRepo = {
  /** 교수의 로그인 정보로 보이는 시험의 상태. 안 보이면 null. */
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  /** 그 시험의 응시: 상태, 배정 값, 제출한 글자 수 합, 점수가 있는지, 답안지를 연 적이 있는지(채점 기록). */
  listAttempts(examId: number): Promise<(SplitRow & { attemptId: number; length: number })[]>;
  /** DB 함수 assign_highlights. 조건이 그사이 바뀌었으면(점수가 들어옴·다른 요청이 먼저 나눔) "conflict". */
  assign(examId: number, on: number[], off: number[]): Promise<"ok" | "conflict">;
};

export async function assignHighlightsCore(input: { examId: unknown }, repo: HighlightsRepo, random: () => number): Promise<AssignResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  const examId = input.examId;
  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "grading") return { ok: false, reason: "not_grading" };

  const attempts = await repo.listAttempts(examId);
  if (attempts.some((a) => a.highlightsOn !== null)) return { ok: false, reason: "already" };
  if (attempts.some((a) => a.scored || a.opened)) return { ok: false, reason: "started" };
  const targets = attempts.filter((a) => a.completed).map(({ attemptId, length }) => ({ attemptId, length }));
  if (targets.length === 0) return { ok: false, reason: "empty" };

  const { on, off } = balancedSplit(targets, random);
  if ((await repo.assign(examId, on, off)) === "conflict") return { ok: false, reason: "conflict" };
  return { ok: true, on: on.length, off: off.length };
}

/** 나눌 수 있는 때인지 (학생 목록의 버튼, 답안지 앞 고르기). 서버가 assignHighlightsCore에서 다시 본다. */
export function splitAvailable(
  examStatus: ExamStatus,
  attempts: readonly SplitRow[],
): boolean {
  return (
    examStatus === "grading" &&
    attempts.some((a) => a.completed) &&
    attempts.every((a) => a.highlightsOn === null && !a.scored && !a.opened)
  );
}
