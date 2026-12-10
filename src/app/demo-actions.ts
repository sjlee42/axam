"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { demoActive, DEMO_ROLE_COOKIE, parseDemoRole } from "@/lib/demo/config";

// 공개 데모의 들어가기·나가기 (lib/demo/config.ts). 로그인 대신 역할 쿠키 하나만 쓴다.

/** 첫 화면의 [교수]·[학생]: 역할 쿠키를 적고 시연용 LMS로. */
export async function enterDemoAction(form: FormData): Promise<void> {
  const role = parseDemoRole(String(form.get("role") ?? ""));
  if (!demoActive() || !role) redirect("/");
  (await cookies()).set(DEMO_ROLE_COOKIE, role, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
  redirect("/lms");
}

/** 로그아웃 자리: 역할 쿠키를 지우고 첫 화면으로. */
export async function leaveDemo(): Promise<never> {
  (await cookies()).delete(DEMO_ROLE_COOKIE);
  redirect("/");
}
