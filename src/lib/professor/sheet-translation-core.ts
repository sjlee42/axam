// 답안지의 [번역 만들기] (구현순서 C-5-5). next/*·server-only에 기대지 않는다. DB 확인은 repo, 번역은 translate로 받는다.
//
// - 끝난(완료) 외국어 응시에서 번역이 빠진 문장만 옮긴다 (번역 확인 단계에서 AI가 실패했거나 마감으로 건너뛴 응시).
// - 번역 확인(학생에게 묻기)은 하지 않는다. 옮기는 일은 학생 번역 확인과 같은 조립(lib/attempt-translation.ts)이 한다.
// - 응시가 교수에게 보이는지(그 시험의 응시인지) 먼저 확인한다. 안 보이면 없는 응시와 같이 not_found.
// - 한국어 응시는 할 일이 없어 0건으로 돌려준다.
import type { AttemptTranslationResult } from "../attempt-translation-core";
import { isPositiveInt } from "../ids";
import type { Database } from "../supabase/database.types";

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

export type SheetTranslationRepo = {
  /** 교수의 로그인 정보로 보이는, 그 시험의 응시 상태. 안 보이면 null. */
  findAttemptStatus(examId: number, attemptId: number): Promise<AttemptStatus | null>;
};

export type SheetTranslationResult = { ok: true; translated: number; failed: number } | { ok: false; reason: "not_found" | "not_completed" };

export async function translateSheetCore(
  input: { examId: unknown; attemptId: unknown },
  repo: SheetTranslationRepo,
  translate: (attemptId: number) => Promise<AttemptTranslationResult>,
): Promise<SheetTranslationResult> {
  const { examId, attemptId } = input ?? {};
  if (!isPositiveInt(examId) || !isPositiveInt(attemptId)) return { ok: false, reason: "not_found" };
  const status = await repo.findAttemptStatus(examId, attemptId);
  if (status === null) return { ok: false, reason: "not_found" };
  if (status !== "completed") return { ok: false, reason: "not_completed" };
  const r = await translate(attemptId);
  if (!r.ok) return r;
  return r.skipped ? { ok: true, translated: 0, failed: 0 } : { ok: true, translated: r.translated, failed: r.failed };
}
