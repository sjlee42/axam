// DB 예외 판별: 마이그레이션의 예외 글·SQLSTATE를 그대로 넣어 본다.
import { describe, expect, it } from "vitest";

import {
  isAiAskBusy,
  isAiQuestionLimitReached,
  isAiTurnLimit,
  isContentLocked,
  isExamCodeFixed,
  isExamCodeTaken,
  isFollowupQuestionRefused,
  isHighlightAssignConflict,
  isMaterialsNotConverted,
  isPastDeadline,
  isPseudonymTaken,
  isScoreRefused,
  isStudentTaken,
  isTimeExtensionRefused,
  isUniqueViolation,
  isWrongStage,
} from "./db-errors";

const msg = (message: string, code?: string) => ({ message, code });

describe("db-errors", () => {
  it("유일 규칙 위반은 SQLSTATE 23505와 제약 이름으로 가린다", () => {
    const taken = msg('duplicate key value violates unique constraint "exams_exam_code_key"', "23505");
    expect(isUniqueViolation(taken)).toBe(true);
    expect(isExamCodeTaken(taken)).toBe(true);
    expect(isStudentTaken(taken)).toBe(false);
    expect(isStudentTaken(msg('... "attempt_identities_exam_student_key"', "23505"))).toBe(true);
    expect(isPseudonymTaken(msg('... "attempts_exam_id_pseudonym_key"', "23505"))).toBe(true);
    // 코드가 다르면 제약 이름이 글에 있어도 아니다
    expect(isExamCodeTaken(msg('"exams_exam_code_key"', "P0001"))).toBe(false);
  });

  it("전용 SQLSTATE AX001~AX003", () => {
    expect(isTimeExtensionRefused(msg("x", "AX001"))).toBe(true);
    expect(isAiAskBusy(msg("ai ask busy (answer 1)", "AX002"))).toBe(true);
    expect(isAiTurnLimit(msg("ai turn limit reached (answer 1, limit 5)", "AX003"))).toBe(true);
    expect(isAiAskBusy(msg("ai ask busy (answer 1)"))).toBe(false);
  });

  it("트리거 예외 글", () => {
    expect(isPastDeadline(msg("past deadline: insert on public.answer_revisions is not allowed (deadline …)"))).toBe(true);
    expect(isWrongStage(msg("wrong stage: insert on public.ai_turns is not allowed (attempt status followup)"))).toBe(true);
    expect(isAiQuestionLimitReached(msg("ai question limit reached (answer 3, limit 5)"))).toBe(true);
    const followup = msg("wrong stage: followup question is not allowed (attempt in_progress, timer started f)");
    expect(isFollowupQuestionRefused(followup)).toBe(true);
    expect(isWrongStage(followup)).toBe(true);
    expect(isScoreRefused(msg("wrong stage: score is not allowed (exam 1, attempt 2)"))).toBe(true);
    expect(isExamCodeFixed(msg("exams: exam_code is fixed after status ready"))).toBe(true);
    expect(isContentLocked(msg("exam content is locked: UPDATE on public.questions (exam status ready)"))).toBe(true);
    expect(isMaterialsNotConverted(msg("materials_not_converted: exam 4 has material pages without text"))).toBe(true);
  });

  it("assign_highlights의 네 가지 충돌", () => {
    for (const m of ["grading has started", "already assigned", "exam is open, not grading", "attempts do not match the completed attempts of exam 1"]) {
      expect(isHighlightAssignConflict(msg(`assign_highlights: ${m}`))).toBe(true);
    }
    expect(isHighlightAssignConflict(msg("connection reset"))).toBe(false);
  });
});
