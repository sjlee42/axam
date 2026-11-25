"use server";

// 학생 화면의 서버 액션. 누구나 보낼 수 있는 POST라서, 액션마다 학생 모듈이 쿠키 세션을 다시 확인한다.
// 예상된 실패는 값으로 돌려준다 (화면이 문구를 고른다).
import { refresh } from "next/cache";

import {
  chooseLanguage,
  replyTranslationChecks,
  reportRefusal,
  saveAnswer,
  saveFollowupAnswer,
  startExam,
  submitAnswers,
  submitFollowupRound,
  submitOnTimeUp,
  submitSubquestion,
  type WriteResult,
} from "@/lib/student/exam";
import { StudentSessionError, type SessionProblem } from "@/lib/student/session";
import type { ExamLanguage } from "@/lib/db-enums";

export type ActionResult = WriteResult | { ok: false; reason: SessionProblem };

async function withSession(run: () => Promise<WriteResult>): Promise<ActionResult> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof StudentSessionError) return { ok: false, reason: e.problem };
    throw e;
  }
}

export async function chooseLanguageAction(language: ExamLanguage): Promise<ActionResult> {
  const result = await withSession(() => chooseLanguage(language));
  refresh();
  return result;
}

export async function startExamAction(): Promise<ActionResult> {
  const result = await withSession(() => startExam());
  refresh();
  return result;
}

/** 자동 저장. 화면을 다시 그리지 않는다 (refresh 없음). */
export async function saveAnswerAction(input: { subquestionId: number; body: string; pasted: boolean }): Promise<ActionResult> {
  return withSession(() => saveAnswer(input));
}

/** 제출: 학생이 누른 제출(button) 또는 화면 타이머가 0이 된 시간 끝(timeup). 화면을 다시 그린다. */
export async function submitAction(kind: "button" | "timeup"): Promise<ActionResult> {
  const result = await withSession(() => (kind === "timeup" ? submitOnTimeUp() : submitAnswers()));
  if (result.ok) refresh();
  return result;
}

/** [이 소문항 내기] (소문항 순서대로 풀기). 다음 소문항이 열리거나(마지막이면 확인 질문으로) 화면을 다시 그린다. */
export async function submitSubquestionAction(input: { subquestionId: number }): Promise<ActionResult> {
  const result = await withSession(() => submitSubquestion(input));
  if (result.ok) refresh();
  return result;
}

/** [AI 거절 신고]: 기록만 남긴다. 화면을 다시 그리지 않는다. */
export async function reportRefusalAction(input: { subquestionId: number; turnNo: number }): Promise<ActionResult> {
  return withSession(() => reportRefusal(input));
}

/** 확인 답 자동 저장 (지금 열린 회차). 화면을 다시 그리지 않는다. */
export async function saveFollowupAnswerAction(input: { round: number; body: string; pasted: boolean }): Promise<ActionResult> {
  return withSession(() => saveFollowupAnswer(input));
}

/**
 * 회차 내기: 학생이 누른 [이 답 내기](button) 또는 그 회차 5분 타이머가 0이 된 시간 끝(timeup). 화면을 다시 그린다
 * (다음 질문을 만드는 화면, 3회차였으면 번역 확인 또는 완료).
 */
export async function submitFollowupRoundAction(input: { round: number; mode: "button" | "timeup" }): Promise<ActionResult> {
  const result = await withSession(() => submitFollowupRound(input));
  if (result.ok) refresh();
  return result;
}

/** 번역 확인 답 (줄마다 같다/다르다 + 메모). 메모를 한국어로 옮기느라 AI를 한 번 기다린다. 끝나면 화면을 다시 그린다. */
export async function replyTranslationChecksAction(input: { sentenceId: number; agrees: boolean; memo: string }[]): Promise<ActionResult> {
  const result = await withSession(() => replyTranslationChecks(input));
  if (result.ok) refresh();
  return result;
}
