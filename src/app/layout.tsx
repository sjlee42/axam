import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

import { demoActive } from "@/lib/demo/config";

export const metadata: Metadata = {
  title: "AXAM",
  description: "AI 허용 서술형 시험",
};

// 글꼴은 시스템 글꼴(globals.css의 --font-sans)을 쓴다. 밝은 화면 하나.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        {demoActive() && <DemoBar />}
        {children}
      </body>
    </html>
  );
}

/** 공개 데모 안내 띠 (lib/demo/config.ts). 어느 화면에서든 첫 화면으로 돌아가 역할을 바꿀 수 있다. */
function DemoBar() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-zinc-900 px-4 py-2 text-center text-sm text-white">
      <span>읽기 전용 데모 · 가상 학생들이 본 시험을 녹화해 보여 줍니다. 저장과 AI 기능은 동작하지 않습니다.</span>
      <Link href="/" className="font-semibold underline underline-offset-2">
        처음으로 · 역할 바꾸기
      </Link>
    </div>
  );
}
