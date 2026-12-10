import Link from "next/link";
import { redirect } from "next/navigation";

import { demoActive } from "@/lib/demo/config";

import { profText } from "../text";
import { LoginForm } from "./login-form";

// 교수 로그인 (S5의 입구). 이미 로그인했어도 이 화면은 그대로 보인다 (다른 계정으로 바꿔 들어올 수 있게).
// 배치는 사이버캠퍼스 로그인과 같다: 왼쪽 소개 면 · 오른쪽 로그인 칸. 학교 로고·사진은 쓰지 않는다 (학교 계정 화면으로 보이지 않게).
export default function LoginPage() {
  if (demoActive()) redirect("/"); // 공개 데모에는 로그인이 없다 (첫 화면에서 교수·학생을 고른다)
  return (
    <main className="flex flex-1 flex-col lg:flex-row">
      <IntroPanel />
      <section className="flex flex-1 flex-col bg-white px-6 py-12 sm:px-12 lg:py-16">
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8">
          <div className="flex flex-col gap-1">
            <h1 className="text-[2rem]">{profText.loginHeading}</h1>
            <p className="text-base text-zinc-700">{profText.loginWelcome}</p>
          </div>
          <LoginForm />
          <p className="text-[0.9375rem] leading-relaxed text-zinc-700">{profText.loginAccountNote}</p>
          <Link href="/" className="btn btn-secondary w-full py-3 text-base">
            {profText.studentEntry}
          </Link>
        </div>
        <p className="mx-auto mt-10 text-sm text-zinc-600">{profText.loginFooter}</p>
      </section>
    </main>
  );
}

/** 왼쪽 소개 면. 좁은 화면에서는 로그인 칸 위에 얇은 띠로 줄어든다. */
function IntroPanel() {
  return (
    <section className="flex flex-col justify-between gap-6 bg-brand-800 px-6 py-6 text-white sm:px-12 lg:w-1/2 lg:py-12">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-lg bg-white text-sm font-bold text-brand-800">AX</span>
        <span className="text-2xl font-bold tracking-tight">{profText.appName}</span>
      </div>
      <div className="hidden max-w-md flex-col gap-4 lg:flex">
        <p className="text-4xl leading-tight font-bold tracking-tight">{profText.loginTagline}</p>
        <p className="text-lg leading-relaxed text-brand-100">{profText.loginIntro}</p>
      </div>
      <span className="hidden lg:block" aria-hidden />
    </section>
  );
}
