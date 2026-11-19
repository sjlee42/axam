"use server";

// 학생 화면의 서버 액션. 누구나 보낼 수 있는 POST라서, 액션마다 학생 모듈이 쿠키 세션을 다시 확인한다.
// 예상된 실패는 값으로 돌려준다 (화면이 문구를 고른다). redirect()는 try 밖에서 부른다.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { chooseLanguage, saveAnswer, startExam, type WriteResult } from "@/lib/student/exam";
import { enterWithCode, StudentSessionError, type SessionProblem } from "@/lib/student/session";
import type { Database } from "@/lib/supabase/database.types";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export type ActionResult = WriteResult | { ok: false; reason: SessionProblem };
export type EnterState = { error: "invalid_code" | "exam_closed" | "completed" | null };

async function withSession(run: () => Promise<WriteResult>): Promise<ActionResult> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof StudentSessionError) return { ok: false, reason: e.problem };
    throw e;
  }
}

export async function enterAction(_prev: EnterState, formData: FormData): Promise<EnterState> {
  const code = formData.get("code");
  const result = await enterWithCode(typeof code === "string" ? code : "");
  if (!result.ok) return { error: result.reason };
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
