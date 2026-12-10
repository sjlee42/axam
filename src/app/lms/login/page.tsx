import "../lms.css";
import { redirect } from "next/navigation";

import { demoActive } from "@/lib/demo/config";

import { lmsText } from "../text";
import { LmsLoginForm } from "./login-form";

// 시연용 LMS 로그인. 교수·학생 모두 이메일과 비밀번호로 들어온다. 배치는 학교 LMS 로그인과 비슷하게: 왼쪽 소개 면 · 오른쪽 로그인 칸.
// 학교 로고·사진·이름은 쓰지 않는다 (학교 계정 화면으로 보이지 않게).
export default function LmsLoginPage() {
  if (demoActive()) redirect("/"); // 공개 데모에는 로그인이 없다 (첫 화면에서 교수·학생을 고른다)
  return (
    <main className="lms flex flex-1 flex-col lg:flex-row">
      <section className="flex flex-col justify-between gap-6 bg-(--lms-top) px-6 py-6 text-white sm:px-12 lg:w-1/2 lg:py-12">
        <div className="flex items-center gap-3">
          <span className="text-2xl font-bold tracking-tight">{lmsText.brand}</span>
          <span className="rounded border border-white/40 px-2 py-0.5 text-xs font-medium">{lmsText.demoChip}</span>
        </div>
        <div className="hidden max-w-md flex-col gap-4 lg:flex">
          <p className="text-4xl leading-tight font-bold tracking-tight">{lmsText.loginTagline}</p>
          <p className="text-lg leading-relaxed text-white/85">{lmsText.loginIntro}</p>
        </div>
        <span className="hidden lg:block" aria-hidden />
      </section>
      <section className="flex flex-1 flex-col justify-center bg-white px-6 py-12 sm:px-12">
        <div className="mx-auto flex w-full max-w-sm flex-col gap-8">
          <div className="flex flex-col gap-1">
            <h1 className="text-[2rem]">{lmsText.loginHeading}</h1>
            <p className="text-base text-zinc-700">{lmsText.loginWelcome}</p>
          </div>
          <LmsLoginForm />
          <p className="text-[0.9375rem] leading-relaxed text-zinc-700">{lmsText.loginNote}</p>
        </div>
      </section>
    </main>
  );
}
