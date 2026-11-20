// 학생별 시간 연장 (FRD 2절 "학생별 시간 연장", 3절 "준비 완료 이후 … 학생별 시간 연장만 바꿀 수 있다", 8절 장애 때, 구현순서 B-8).
// next/*·server-only에 기대지 않는다.
//
// - 학생 목록에서 응시를 여럿 골라 같은 분·사유로 한 번에 넣는다 (한 명도 된다). 고른 응시마다 time_extensions 한 줄.
// - 분 단위 정수, 0은 받지 않는다. 음수는 잘못 넣은 연장을 바로잡는 줄이다 (지우지 않고 쌓는다, DB append_only).
//   한 번에 ±EXTENSION_MAX_MINUTES분까지, 넣은 뒤 그 응시의 연장 합이 음수가 되면 받지 않는다.
// - 사유는 필수, 한 줄, EXTENSION_REASON_MAX자까지.
// - 시험이 준비 완료·응시 중일 때만. 응시는 아직 제출하지 않은 것만 (발급·입장·응시 중).
//   마감이 지났지만 아직 제출 처리되지 않은 응시(브라우저가 꺼져 있던 학생)도 받는다: 연장하면 다음 요청 때 마감이 다시 계산되어 되살아난다.
//   제출한 뒤(확인 질문 중부터)는 받지 않는다. 확인 질문 10분에는 연장이 붙지 않는다 (rules.ts FOLLOWUP_MINUTES).
// - 하나라도 받을 수 없으면 아무것도 넣지 않는다 (같은 사유로 넣은 묶음이 반만 들어가지 않게). 넣기는 한 번의 insert다.
// - DB 트리거(time_extensions_check)도 같은 두 가지(제출 전, 합 0 이상)를 응시 줄을 잠그고 확인한다.
//   확인과 넣기 사이에 제출되거나 다른 연장이 들어와 DB가 거절하면, 한 번 더 읽어 같은 실패 이유로 알린다.
// - 학생 화면은 따로 알리지 않는다: 타이머가 0이 되면 시간 끝 제출을 부르고, 서버가 아직 마감 전이라고 거절하면 남은 시간을 다시 받는다.
import type { Database } from "../supabase/database.types";
import { extensionTotalSeconds } from "../rules";
import { isPositiveInt } from "../ids";

type ExamStatus = Database["public"]["Enums"]["exam_status"];
type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

/** 한 번에 늘리거나 줄일 수 있는 분. */
export const EXTENSION_MAX_MINUTES = 120;
/** 사유 최대 글자 수. */
export const EXTENSION_REASON_MAX = 200;
/** 한 번에 고를 수 있는 응시 수 (요청 하나의 크기 상한). */
export const EXTENSION_MAX_ATTEMPTS = 1000;

export const EXTENDABLE_EXAM_STATUSES: readonly ExamStatus[] = ["ready", "open"];
export const EXTENDABLE_ATTEMPT_STATUSES: readonly AttemptStatus[] = ["issued", "entered", "in_progress"];

export const examAllowsExtension = (status: ExamStatus) => EXTENDABLE_EXAM_STATUSES.includes(status);
export const attemptAllowsExtension = (status: AttemptStatus) => EXTENDABLE_ATTEMPT_STATUSES.includes(status);

export type ExtensionAttempt = { id: number; pseudonym: string; status: AttemptStatus; extensionSeconds: number[] };

export type ExtensionRepo = {
  /** 교수의 로그인 정보로 보이는 시험의 상태. 안 보이면 null. */
  findExamStatus(examId: number): Promise<ExamStatus | null>;
  /** 그 시험의 응시 중 ids에 든 것 (교수의 로그인 정보로 보이는 것만), 지금까지의 연장 초와 함께. */
  findAttempts(examId: number, attemptIds: number[]): Promise<ExtensionAttempt[]>;
  /** 연장 줄을 한 번에 넣는다. DB 트리거가 거절하면(그 사이 제출·다른 연장) false, 아무것도 들어가지 않는다. */
  insert(rows: { attemptId: number; seconds: number; reason: string }[]): Promise<boolean>;
};

export type ExtensionResult =
  | { ok: true; count: number }
  | { ok: false; reason: "invalid" | "not_found" | "exam_closed" }
  /** 제출한 응시(submitted) 또는 넣으면 연장 합이 음수가 되는 응시(negative_total). 가명을 돌려준다. */
  | { ok: false; reason: "submitted" | "negative_total"; pseudonyms: string[] };

type ParsedInput = { examId: number; attemptIds: number[]; seconds: number; reason: string };

/** 입력 확인. 응시 번호는 겹치면 하나로, 사유는 앞뒤 공백을 뗀다. 틀리면 null. */
export function parseExtensionInput(input: { examId: unknown; attemptIds: unknown; minutes: unknown; reason: unknown }): ParsedInput | null {
  if (!input || typeof input !== "object") return null;
  const { examId, attemptIds, minutes, reason } = input;
  if (!isPositiveInt(examId)) return null;
  if (!Array.isArray(attemptIds) || attemptIds.length === 0 || !attemptIds.every(isPositiveInt)) return null;
  const ids = [...new Set(attemptIds)];
  if (ids.length > EXTENSION_MAX_ATTEMPTS) return null;
  if (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes === 0 || Math.abs(minutes) > EXTENSION_MAX_MINUTES) return null;
  if (typeof reason !== "string") return null;
  const text = reason.trim();
  if (text === "" || [...text].length > EXTENSION_REASON_MAX || /[\r\n]/.test(text)) return null;
  return { examId, attemptIds: ids, seconds: minutes * 60, reason: text };
}

export async function addTimeExtensionsCore(
  input: { examId: unknown; attemptIds: unknown; minutes: unknown; reason: unknown },
  repo: ExtensionRepo,
): Promise<ExtensionResult> {
  const parsed = parseExtensionInput(input);
  if (!parsed) return { ok: false, reason: "invalid" };

  const examStatus = await repo.findExamStatus(parsed.examId);
  if (examStatus === null) return { ok: false, reason: "not_found" };
  if (!examAllowsExtension(examStatus)) return { ok: false, reason: "exam_closed" };

  const attempts = await repo.findAttempts(parsed.examId, parsed.attemptIds);
  if (attempts.length !== parsed.attemptIds.length) return { ok: false, reason: "not_found" };

  const refused = refuseExtension(attempts, parsed.seconds);
  if (refused) return refused;

  if (await repo.insert(attempts.map((a) => ({ attemptId: a.id, seconds: parsed.seconds, reason: parsed.reason })))) {
    return { ok: true, count: attempts.length };
  }
  // DB가 거절했다: 그 사이 바뀐 상태를 다시 읽어 이유를 알린다.
  const again = refuseExtension(await repo.findAttempts(parsed.examId, parsed.attemptIds), parsed.seconds);
  if (again) return again;
  throw new Error("time extension refused by DB, but the re-check found no reason");
}

function refuseExtension(attempts: ExtensionAttempt[], seconds: number): ExtensionResult | null {
  const submitted = attempts.filter((a) => !attemptAllowsExtension(a.status));
  if (submitted.length > 0) return { ok: false, reason: "submitted", pseudonyms: submitted.map((a) => a.pseudonym) };
  const negative = attempts.filter((a) => extensionTotalSeconds(a.extensionSeconds) + seconds < 0);
  if (negative.length > 0) return { ok: false, reason: "negative_total", pseudonyms: negative.map((a) => a.pseudonym) };
  return null;
}

/** 연장 합을 화면에 보이는 글 ("+10분", "-5분", "+1분 30초"). 0이면 null. */
export function formatExtension(totalSeconds: number): string | null {
  if (totalSeconds === 0) return null;
  const sign = totalSeconds > 0 ? "+" : "-";
  const abs = Math.abs(totalSeconds);
  const min = Math.floor(abs / 60);
  const sec = abs % 60;
  return `${sign}${min > 0 ? `${min}분` : ""}${min > 0 && sec > 0 ? " " : ""}${sec > 0 ? `${sec}초` : ""}`;
}
