// [하이라이트 없이 채점] (FRD 9절). next/*·server-only에 기대지 않는다.
//
// 하이라이트 만들기가 계속 실패하는 응시를 교수가 하이라이트 없이 채점하도록 뺀다 (attempts.highlights_excluded_at, 보안 점검 중요 7,
// grading-core의 준비됨). 뺀 응시는 [하이라이트 만들기]도 건너뛴다.
// 시험이 채점 중이고, 응시가 완료이고, 그 답안지를 연 적(채점 기록)이 없을 때만 뺀다. 한 번 빼면 되돌릴 수 없다.
import type { AttemptStatus, ExamStatus } from "../db-enums";
import { isPositiveInt } from "../ids";

export type ExcludeResult = { ok: true } | { ok: false; reason: "invalid" | "not_found" | "conflict" };

export type ExcludeRepo = {
  /** 교수의 로그인 정보로 보이는 응시: 시험·응시 상태, 이미 뺐는지, 답안지를 연 적이 있는지(채점 기록). 안 보이면 null. */
  findAttempt(attemptId: number): Promise<{ examStatus: ExamStatus; attemptStatus: AttemptStatus; excluded: boolean; opened: boolean } | null>;
  /** 비어 있을 때만 뺀 시각을 적는다. 다른 요청이 먼저 적었으면 false. */
  exclude(attemptId: number): Promise<boolean>;
};

/** [하이라이트 없이 채점]. 채점 중·응시 완료·답안지를 열기 전에만, 한 번만. */
export async function excludeHighlightsCore(input: { attemptId: unknown }, repo: ExcludeRepo): Promise<ExcludeResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.attemptId)) return { ok: false, reason: "invalid" };
  const attempt = await repo.findAttempt(input.attemptId);
  if (!attempt) return { ok: false, reason: "not_found" };
  if (attempt.examStatus !== "grading" || attempt.attemptStatus !== "completed" || attempt.excluded || attempt.opened) return { ok: false, reason: "conflict" };
  if (!(await repo.exclude(input.attemptId))) return { ok: false, reason: "conflict" };
  return { ok: true };
}
