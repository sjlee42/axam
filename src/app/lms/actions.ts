"use server";

import { redirect } from "next/navigation";

import { demoActive } from "@/lib/demo/config";
import { parseLmsLogin } from "@/lib/lms/login-core";
import { getLmsViewer, LMS_LOGIN_PATH } from "@/lib/lms/viewer";
import type { EnterFailure } from "@/lib/student/session-core";
import { enterExam } from "@/lib/student/session";
import { createProfessorClient } from "@/lib/supabase/professor";

import { leaveDemo } from "../demo-actions";

// 시연용 LMS의 서버 액션: 로그인·로그아웃·학생의 응시 코드 입장. redirect()는 try 밖에서 부른다.

/** 틀렸을 때 이메일은 돌려준다 (폼이 비워지므로 다시 채운다). 비밀번호는 돌려주지 않는다. */
export type LmsLoginState = { error: "invalid" | "failed" | null; email: string };

/** 교수·학생 모두 이메일 로그인. 로그인은 됐지만 교수도 학생도 아니면 다시 로그아웃하고 "맞지 않음"으로 알린다. */
export async function lmsLoginAction(_prev: LmsLoginState, form: FormData): Promise<LmsLoginState> {
  const typed = form.get("email");
  const email = typeof typed === "string" ? typed.slice(0, 254) : "";
  const input = parseLmsLogin(form);
  if (!input) return { error: "invalid", email };
  const supabase = await createProfessorClient();
  const { error } = await supabase.auth.signInWithPassword(input);
  if (error) return { error: "failed", email };
  if (!(await getLmsViewer())) {
    await supabase.auth.signOut();
    return { error: "failed", email };
  }
  redirect("/lms");
}

export async function lmsLogoutAction(): Promise<void> {
  if (demoActive()) await leaveDemo();
  const supabase = await createProfessorClient();
  await supabase.auth.signOut();
  redirect(LMS_LOGIN_PATH);
}

export type CodeEnterState = { error: EnterFailure | "not_student" | null; examCode: string };

/** 학생: 응시 코드만 넣는다. 학번·이름은 로그인한 계정에서 꺼낸다 (폼으로 받지 않는다). */
export async function enterByCodeAction(_prev: CodeEnterState, form: FormData): Promise<CodeEnterState> {
  const typed = form.get("examCode");
  const examCode = typeof typed === "string" ? typed.slice(0, 100) : "";
  const viewer = await getLmsViewer();
  if (viewer?.role !== "student") return { error: "not_student", examCode };
  if (demoActive()) redirect("/exam"); // 공개 데모: 코드 없이 데모 응시로
  const result = await enterExam({ studentNo: viewer.studentNo, name: viewer.name, examCode });
  if (!result.ok) return { error: result.reason, examCode };
  redirect("/exam");
}
