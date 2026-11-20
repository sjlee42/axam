import Link from "next/link";

import { EnterForm } from "./enter-form";
import { dict, entryText } from "./exam/i18n";
import { profText } from "./prof/text";

// 학생 입장 화면: 학번·이름·시험ID를 받는다 (학생에게는 계정이 없다. 언어를 고르기 전이라 세 언어를 함께 쓴다).
export default function Home() {
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <span className="topbar-title">{dict.ko.appName}</span>
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center px-4 py-12 sm:py-20">
        <div className="card flex w-full max-w-sm flex-col gap-6 p-8">
          <h1>{entryText.title}</h1>
          <EnterForm />
        </div>
        <Link href="/prof/login" className="mt-6 text-sm text-zinc-500 hover:text-zinc-800 hover:underline">
          {profText.loginTitle}
        </Link>
      </main>
    </>
  );
}
