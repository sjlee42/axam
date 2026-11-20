"use server";

// 학생 화면의 서버 액션. 누구나 보낼 수 있는 POST라서, 액션마다 학생 모듈이 쿠키 세션을 다시 확인한다.
// 예상된 실패는 값으로 돌려준다 (화면이 문구를 고른다). redirect()는 try 밖에서 부른다.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import {
  chooseLanguage,
  replyTranslationChecks,
  reportRefusal,
  saveAnswer,
  saveFollowupAnswer,
  startExam,
  submitAnswers,
  submitFollowup,
  submitFollowupOnTimeUp,
  submitOnTimeUp,
  type WriteResult,
} from "@/lib/student/exam";
import type { EnterFailure } from "@/lib/student/session-core";
import { enterExam, StudentSessionError, type SessionProblem } from "@/lib/student/session";
import type { Database } from "@/lib/supabase/database.types";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export type ActionResult = WriteResult | { ok: false; reason: SessionProblem };
/** 틀렸을 때 넣은 값을 돌려준다 (폼이 비워지므로 다시 채운다). */
export type EnterState = { error: EnterFailure | null; studentNo: string; name: string; examCode: string };

async function withSession(run: () => Promise<WriteResult>): Promise<ActionResult> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof StudentSessionError) return { ok: false, reason: e.problem };
    throw e;
  }
}

export async function enterAction(_prev: EnterState, formData: FormData): Promise<EnterState> {
  const field = (key: string, max: number) => {
    const v = formData.get(key);
    return typeof v === "string" ? v.slice(0, max) : "";
  };
  const input = { studentNo: field("studentNo", 100), name: field("name", 100), examCode: field("examCode", 100) };
  const result = await enterExam(input);
  if (!result.ok) return { error: result.reason, ...input };
  redirect("/exam");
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

/** [AI 거절 신고]: 기록만 남긴다. 화면을 다시 그리지 않는다. */
export async function reportRefusalAction(input: { subquestionId: number; turnNo: number }): Promise<ActionResult> {
  return withSession(() => reportRefusal(input));
}

/** 확인 답 자동 저장. 화면을 다시 그리지 않는다. */
export async function saveFollowupAnswerAction(input: { subquestionId: number; body: string; pasted: boolean }): Promise<ActionResult> {
  return withSession(() => saveFollowupAnswer(input));
}

/** 확인 답 제출: 학생이 누른 제출(button) 또는 10분 타이머가 0이 된 시간 끝(timeup). 화면을 다시 그린다. */
export async function submitFollowupAction(kind: "button" | "timeup"): Promise<ActionResult> {
  const result = await withSession(() => (kind === "timeup" ? submitFollowupOnTimeUp() : submitFollowup()));
  if (result.ok) refresh();
  return result;
}

/** 번역 확인 답 (줄마다 같다/다르다 + 메모). 메모를 한국어로 옮기느라 AI를 한 번 기다린다. 끝나면 화면을 다시 그린다. */
export async function replyTranslationChecksAction(input: { sentenceId: number; agrees: boolean; memo: string }[]): Promise<ActionResult> {
  const result = await withSession(() => replyTranslationChecks(input));
  if (result.ok) refresh();
  return result;
}
