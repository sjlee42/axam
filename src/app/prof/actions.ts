"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { parseLoginForm } from "@/lib/professor/auth-core";
import { ProfessorAuthError } from "@/lib/professor/read";
import { saveScore, startGrading } from "@/lib/professor/write";
import { createProfessorClient } from "@/lib/supabase/professor";

/** 틀렸을 때 이메일은 돌려준다 (폼이 비워지므로 다시 채운다). 비밀번호는 돌려주지 않는다. */
export type LoginState = { error: "invalid" | "failed" | null; email: string };

/** 교수 로그인 (이메일 + 비밀번호). 틀린 이유는 가려서 알려 준다 (없는 계정인지 틀린 비밀번호인지 말하지 않는다). */
export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const input = parseLoginForm(form);
  const typed = form.get("email");
  const email = typeof typed === "string" ? typed.slice(0, 254) : "";
  if (!input) return { error: "invalid", email };
  const supabase = await createProfessorClient();
  const { error } = await supabase.auth.signInWithPassword(input);
  if (error) return { error: "failed", email };
  redirect("/prof"); // try 밖에서 (redirect는 예외로 동작한다)
}

export async function logoutAction(): Promise<void> {
  const supabase = await createProfessorClient();
  await supabase.auth.signOut();
  redirect("/prof/login");
}

export type ScoreActionResult = { ok: true } | { ok: false; reason: "not_found" | "conflict" | "invalid" | "not_logged_in" | "error" };

/** 점수 저장. 교수 확인·대상 확인은 write.ts가 매번 한다 (서버 액션은 proxy를 믿지 않는다). */
export async function saveScoreAction(input: { answerId: number; points: number; memo: string; workSessionId?: number }): Promise<ScoreActionResult> {
  try {
    const result = await saveScore(input);
    if (result.ok) refresh(); // 지금 점수·이력·학생 목록의 개수를 다시 그린다
    return result;
  } catch (e) {
    if (e instanceof ProfessorAuthError) return { ok: false, reason: "not_logged_in" };
    // 답안지 전체가 오류 화면으로 바뀌면 다른 칸에 넣어 둔 값이 사라진다. 그 칸에만 알린다.
    console.error("saveScoreAction", e);
    return { ok: false, reason: "error" };
  }
}

/** 답안지를 열면 화면이 부른다: 채점 시간 시작. 채점할 수 없는 응시면 기록하지 않는다. */
export async function startGradingAction(input: { attemptId: number }): Promise<{ workSessionId: number | null }> {
  try {
    const result = await startGrading(input);
    return { workSessionId: result.ok ? result.workSessionId : null };
  } catch (e) {
    if (!(e instanceof ProfessorAuthError)) console.error("startGradingAction", e);
    return { workSessionId: null };
  }
}
