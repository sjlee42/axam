// 번역 확인 (구현순서 B-7 기본, FRD 10절 "번역 확인"). next/*·server-only에 기대지 않는다. DB는 repo로 받는다.
//
// 외국어 응시는 확인 질문이 끝나면 번역 확인으로 온다 (submit-core). 여기서
//   ① 답안·확인 답변을 한국어로 옮기고 뜻이 달라진 문장을 찾는다 (attempt-translation-core, 화면이 처음 열 때 한 번)
//   ② 뜻이 달라진 문장이 없으면 바로 완료. 있으면 그 문장의 원문과 역번역만 보여 주고 "내 뜻이 맞다/아니다" + 짧은 메모를 받는다.
//   ③ 다 답하면 메모를 한국어로 옮기고(교수 화면의 번역문 옆) 완료로 넘긴다.
// - 답안은 고칠 수 없다. 학생은 자기 답안의 한국어 번역을 보지 않는다 (역번역만 본다).
// - AI가 실패하면 (한 칸이라도) "준비하지 못했습니다" + [다시 시도] 한 번. 처음 실패할 때 attempts.translation_check_missed_at을 적고
//   (새로 고침으로 재시도를 건너뛰어도 교수 답안지에 "번역 확인 못 받음"이 남는다), 재시도로 모든 칸이 성공하면 되돌린다.
//   재시도도 실패하면 붙잡지 않는다: 준비된 줄이 있으면 그것만 받고, 없으면 완료로 넘긴다 (번역은 교수가 답안지에서 다시 만든다).
// - 시간 제한(제안 최대 3분)은 아직 정하지 않아 두지 않았다.
import type { TermPair } from "../glossary";
import type { Database } from "../supabase/database.types";
import type { WriteResult } from "./exam-core";
import type { StudentSession } from "./session-core";

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

/** 메모 한 줄의 길이 (FRD 제안: 문장당 100자). */
export const TRANSLATION_MEMO_MAX = 100;

export type CheckRow = {
  sentenceId: number;
  subquestionId: number;
  isFollowup: boolean;
  position: number;
  /** 학생이 쓴 원문 문장. */
  original: string;
  /** 보여 줄 역번역 (translation_checks.back_translation). */
  backTranslation: string;
  replied: boolean;
};

export type TranslationCheckRepo = {
  /** 그 응시의 확인 줄 전부 (문항·소문항·문장 순). */
  checks(attemptId: number): Promise<CheckRow[]>;
  /** 아직 답하지 않은 줄에만 쓴다 (한 번 적으면 고정). */
  reply(rows: { sentenceId: number; agrees: boolean; memo: string | null }[]): Promise<void>;
  setMemoKo(rows: { sentenceId: number; memoKo: string }[]): Promise<void>;
  /** 그 응시의 답안·확인 답변에서 대응표 용어로 옮긴 말 (translation_terms), 같은 짝은 한 번. */
  terms(attemptId: number): Promise<TermPair[]>;
  changeStatus(attemptId: number, from: AttemptStatus, to: AttemptStatus): Promise<boolean>;
  /** 번역 확인을 (일부라도) 못 받았다고 적는다(true, 이미 적혀 있으면 그 시각을 둔다) / 지운다(false). */
  setMissed(attemptId: number, missed: boolean): Promise<void>;
};

export type CheckItem = Omit<CheckRow, "replied">;
/** terms: 핵심 개념어 대응표 (FRD 10절, 학생이 쓴 말 ↔ 강의자료의 한국어 용어). 확인할 문장과 같이 보인다. */
/** missed: 번역 확인을 (일부라도) 준비하지 못한 채 넘어간다 (재시도 뒤). failed: 처음 준비가 실패 → 화면이 [다시 시도]를 보인다. */
export type TranslationCheckView =
  | { ok: true; done: true; missed?: true }
  | { ok: true; done: false; failed: true }
  | { ok: true; done: false; items: CheckItem[]; terms: TermPair[]; missed?: true }
  | { ok: false; reason: "wrong_stage" };

/**
 * 번역 확인 화면을 열 때. 확인 줄이 아직 없거나 [다시 시도](retry)면 prepare(번역 + 뜻 비교)를 돌린다.
 * prepare는 한 칸이라도 실패했는지 돌려준다 (실패한 칸만 다시 하는 것은 attempt-translation-core가 맡는다).
 * 답할 줄이 없으면 완료로 넘긴다.
 */
export async function prepareTranslationCheckCore(
  session: StudentSession,
  repo: TranslationCheckRepo,
  prepare: () => Promise<{ failed: boolean }>,
  opts: { retry: boolean } = { retry: false },
): Promise<TranslationCheckView> {
  if (session.status === "completed") return { ok: true, done: true };
  if (session.status !== "translation_check") return { ok: false, reason: "wrong_stage" };
  let rows = await repo.checks(session.attemptId);
  let missed = false;
  if (rows.length === 0 || opts.retry) {
    const { failed } = await prepare();
    if (failed) await repo.setMissed(session.attemptId, true);
    else if (opts.retry) await repo.setMissed(session.attemptId, false);
    if (failed && !opts.retry) return { ok: true, done: false, failed: true };
    missed = failed;
    rows = await repo.checks(session.attemptId);
  }
  const pending = rows.filter((r) => !r.replied);
  if (pending.length === 0) {
    await repo.changeStatus(session.attemptId, "translation_check", "completed"); // false면 다른 요청이 먼저 끝냈다
    return missed ? { ok: true, done: true, missed: true } : { ok: true, done: true };
  }
  const view = {
    ok: true as const,
    done: false as const,
    items: pending.map((r) => ({ sentenceId: r.sentenceId, subquestionId: r.subquestionId, isFollowup: r.isFollowup, position: r.position, original: r.original, backTranslation: r.backTranslation })),
    terms: await repo.terms(session.attemptId),
  };
  return missed ? { ...view, missed: true } : view;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * 학생의 답: 보여 준 줄마다 하나씩 (빠지거나 남의 줄이면 받지 않는다). 메모를 옮기는 데 실패해도 완료로 넘긴다 (원문 메모는 남는다).
 * translateMemos는 메모를 한국어로 옮겨 sentenceId → 한국어를 돌려준다 (실패하면 빈 Map).
 */
export async function replyTranslationChecksCore(
  session: StudentSession,
  input: unknown,
  repo: TranslationCheckRepo,
  translateMemos: (memos: { sentenceId: number; memo: string }[]) => Promise<Map<number, string>>,
): Promise<WriteResult> {
  if (session.status === "completed") return { ok: true };
  if (session.status !== "translation_check") return { ok: false, reason: "wrong_stage" };
  if (!Array.isArray(input)) return { ok: false, reason: "invalid_input" };
  const answers: { sentenceId: number; agrees: boolean; memo: string | null }[] = [];
  for (const a of input) {
    if (!isObj(a) || typeof a.sentenceId !== "number" || !Number.isSafeInteger(a.sentenceId) || typeof a.agrees !== "boolean") return { ok: false, reason: "invalid_input" };
    if (a.memo !== undefined && a.memo !== null && typeof a.memo !== "string") return { ok: false, reason: "invalid_input" };
    const memo = typeof a.memo === "string" ? a.memo.trim() : "";
    if ([...memo].length > TRANSLATION_MEMO_MAX) return { ok: false, reason: "invalid_input" };
    answers.push({ sentenceId: a.sentenceId, agrees: a.agrees, memo: memo || null });
  }
  const pending = (await repo.checks(session.attemptId)).filter((r) => !r.replied);
  const want = new Set(pending.map((r) => r.sentenceId));
  const got = new Set(answers.map((a) => a.sentenceId));
  if (got.size !== answers.length || got.size !== want.size || [...got].some((id) => !want.has(id))) return { ok: false, reason: "invalid_input" };

  await repo.reply(answers);
  const memos = answers.flatMap((a) => (a.memo ? [{ sentenceId: a.sentenceId, memo: a.memo }] : []));
  if (memos.length > 0) {
    const ko = await translateMemos(memos);
    const rows = memos.flatMap((m) => (ko.has(m.sentenceId) ? [{ sentenceId: m.sentenceId, memoKo: ko.get(m.sentenceId)! }] : []));
    if (rows.length > 0) await repo.setMemoKo(rows);
  }
  await repo.changeStatus(session.attemptId, "translation_check", "completed");
  return { ok: true };
}
