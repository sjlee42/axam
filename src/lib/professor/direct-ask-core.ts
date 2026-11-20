// 직접 물어볼 학생 (FRD 9절 "직접 물어볼 학생 표시", 구현순서 C-5 4). next/*·server-only에 기대지 않는다.
//
// - 교수가 이유를 골라 체크한다: 확인 답이 안 맞음(followup_mismatch) / 번역이 의심스러움(translation_doubt). 이유마다 한 줄.
// - 물어보는 일은 시스템 밖에서 하고, 결과를 한 줄 적는다.
// - direct_asks는 한 번 적으면 고정이다 (DB fill_once): 체크는 풀 수 없고, 결과는 한 번만 적는다. 화면이 적기 전에 한 번 더 묻는다.
// - 끝난(완료) 응시에만 받는다. 아직 쓰는 중인 답안을 두고 물어볼 학생을 정하지 않는다.
// - 번역이 의심스러움은 외국어 응시에만 받는다 (한국어 응시에는 번역이 없다).
import type { Database } from "../supabase/database.types";

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];
type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export const DIRECT_ASK_REASONS = ["followup_mismatch", "translation_doubt"] as const;
export type DirectAskReason = (typeof DIRECT_ASK_REASONS)[number];

/** 결과 한 줄의 최대 글자 수. */
export const DIRECT_ASK_RESULT_MAX = 200;

export type DirectAsk = { reason: DirectAskReason; result: string | null; resultAt: string | null };

/** 그 응시에서 고를 수 있는 이유. */
export function directAskReasons(language: ExamLanguage | null): DirectAskReason[] {
  return language === "en" || language === "zh" ? [...DIRECT_ASK_REASONS] : ["followup_mismatch"];
}

export type DirectAskResult = { ok: true } | { ok: false; reason: "invalid" | "not_found" | "conflict" };

export type DirectAskRepo = {
  /** 교수의 로그인 정보로 보이는 응시. 안 보이면 null. */
  findAttempt(attemptId: number): Promise<{ status: AttemptStatus; language: ExamLanguage | null } | null>;
  /** 체크 한 줄. 같은 이유가 이미 있으면 false. */
  insert(attemptId: number, reason: DirectAskReason): Promise<boolean>;
  /** 결과가 비어 있는 줄에만 적는다. 줄이 없거나 이미 적혔으면 false. */
  setResult(attemptId: number, reason: DirectAskReason, result: string): Promise<boolean>;
};

const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const isReason = (v: unknown): v is DirectAskReason => typeof v === "string" && (DIRECT_ASK_REASONS as readonly string[]).includes(v);

async function findAllowed(repo: DirectAskRepo, attemptId: number, reason: DirectAskReason): Promise<DirectAskResult> {
  const attempt = await repo.findAttempt(attemptId);
  if (!attempt) return { ok: false, reason: "not_found" };
  if (attempt.status !== "completed") return { ok: false, reason: "conflict" };
  if (!directAskReasons(attempt.language).includes(reason)) return { ok: false, reason: "invalid" };
  return { ok: true };
}

export async function markDirectAskCore(input: { attemptId: unknown; reason: unknown }, repo: DirectAskRepo): Promise<DirectAskResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.attemptId) || !isReason(input.reason)) return { ok: false, reason: "invalid" };
  const allowed = await findAllowed(repo, input.attemptId, input.reason);
  if (!allowed.ok) return allowed;
  return (await repo.insert(input.attemptId, input.reason)) ? { ok: true } : { ok: false, reason: "conflict" };
}

export async function writeDirectAskResultCore(input: { attemptId: unknown; reason: unknown; result: unknown }, repo: DirectAskRepo): Promise<DirectAskResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.attemptId) || !isReason(input.reason) || typeof input.result !== "string") {
    return { ok: false, reason: "invalid" };
  }
  const result = input.result.trim();
  if (result === "" || [...result].length > DIRECT_ASK_RESULT_MAX || /[\r\n]/.test(result)) return { ok: false, reason: "invalid" };
  const allowed = await findAllowed(repo, input.attemptId, input.reason);
  if (!allowed.ok) return allowed;
  return (await repo.setResult(input.attemptId, input.reason, result)) ? { ok: true } : { ok: false, reason: "conflict" };
}
