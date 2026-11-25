// 학생 목록의 [하이라이트 만들기]: 시험 하나의 끝난 응시마다 시험 뒤 일괄 처리(after-exam-core)를 돌린다.
// 응시 하나의 일(채점 기준 항목에 맞춘 기준 관련 문장, AI 옮김 문장, 확인 답 일치 판정)은 processAttemptCore가 한다.
// 이미 만든 칸·판정한 질문은 그쪽이 건너뛰므로 여러 번 눌러도 된다. 실패한 칸은 다시 누르면 그것만 다시 한다.
// next/*·server-only에 기대지 않는다. DB는 repo, 응시 하나 처리는 process로 받는다.
import type { AfterExamResult, Tally } from "../after-exam-core";
import type { ExamStatus } from "../db-enums";
import { isPositiveInt } from "../ids";

/** 하이라이트를 만들 수 있는 시험 상태. 끝난 응시는 응시 중에도 생긴다. 채점 완료 뒤에는 만들지 않는다. */
export const AFTER_EXAM_STATUSES = ["open", "grading"] as const satisfies readonly ExamStatus[];
/** 동시에 처리하는 응시 수 (scripts/after_exam.ts의 기본값과 같다). 응시 하나 안에서도 칸·질문이 동시에 돈다. */
export const AFTER_EXAM_CONCURRENCY = 3;

export type AfterExamRunRepo = {
  /** 교수에게 보이는 시험의 상태. 안 보이면 null. */
  findExamStatus(examId: number): Promise<ExamStatus | null>;
  /** 처리할 응시: 끝났고(completed) 하이라이트 없이 채점으로 빼지 않은 응시. */
  listTargetAttempts(examId: number): Promise<number[]>;
};

export type AfterExamRunResult =
  | { ok: false; reason: "invalid" | "not_found" | "not_now" }
  | { ok: true; attempts: number; highlights: Tally; verdicts: Tally; errors: number };

const zero = (): Tally => ({ done: 0, skipped: 0, failed: 0 });
const add = (a: Tally, b: Tally): Tally => ({ done: a.done + b.done, skipped: a.skipped + b.skipped, failed: a.failed + b.failed });

export async function runAfterExamCore(
  input: { examId: unknown },
  repo: AfterExamRunRepo,
  process: (attemptId: number) => Promise<AfterExamResult>,
  concurrency: number = AFTER_EXAM_CONCURRENCY,
): Promise<AfterExamRunResult> {
  if (!isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  const status = await repo.findExamStatus(input.examId);
  if (status === null) return { ok: false, reason: "not_found" };
  if (!(AFTER_EXAM_STATUSES as readonly ExamStatus[]).includes(status)) return { ok: false, reason: "not_now" };

  const attempts = await repo.listTargetAttempts(input.examId);
  const results = await mapLimit(attempts, concurrency, async (id) => {
    try {
      return await process(id);
    } catch (e) {
      console.error("runAfterExamCore attempt", id, e);
      return null;
    }
  });

  const done = results.filter((r): r is Extract<AfterExamResult, { ok: true }> => r !== null && r.ok);
  return {
    ok: true,
    attempts: attempts.length,
    highlights: done.reduce((t, r) => add(t, r.highlights), zero()),
    verdicts: done.reduce((t, r) => add(t, r.verdicts), zero()),
    errors: attempts.length - done.length,
  };
}

/** items를 limit개씩 동시에 돌린다. 결과는 items 순서. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

export type PendingRow = {
  completed: boolean;
  excluded: boolean;
  /** 회차 응시(시험 전체 3회)인데 응시 판정이 아직 없는지. 예전 응시는 false (칸마다 unjudgedQuestion으로 센다). */
  unjudgedRounds?: boolean;
  /** 답안 칸마다: 하이라이트를 만들었는지, 판정 안 된 확인 질문이 있는지. */
  answers: readonly { highlighted: boolean; unjudgedQuestion: boolean }[];
};

/** 하이라이트나 확인 답 일치가 아직 빠진 끝난 응시 수 (하이라이트 없이 채점으로 뺀 응시는 세지 않는다). 0이면 [하이라이트 만들기]를 보이지 않는다. */
export function afterExamPending(rows: readonly PendingRow[]): number {
  return rows.filter((r) => r.completed && !r.excluded && (r.unjudgedRounds === true || r.answers.some((a) => !a.highlighted || a.unjudgedQuestion))).length;
}
