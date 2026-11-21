import Link from "next/link";
import { Suspense } from "react";

import { DEMO_COURSES } from "@/lib/lms/courses";
import { requireLmsViewer } from "@/lib/lms/viewer";

import { lmsText } from "../text";

// 시연용 LMS 첫 화면: 왼쪽 My Page 메뉴(기능 없음) + 강좌 전체보기. 교수·학생 모두 시연 과목을 본다.
export default function LmsDashboard() {
  return (
    <>
      <aside className="hidden w-60 shrink-0 border-r border-(--lms-line) bg-(--lms-menu) px-4 py-6 lg:block">
        <p className="px-3 text-[0.9375rem] font-bold">{lmsText.myPage}</p>
        <ul className="mt-3 flex flex-col gap-1">
          {lmsText.myPageMenu.map((label, i) => (
            <li key={label} title={i === 0 ? undefined : lmsText.deadHint} className={`cursor-default rounded-md px-3 py-2 text-[0.9375rem] ${i === 0 ? "bg-zinc-200 font-semibold" : "text-(--lms-sub)"}`}>
              {label}
            </li>
          ))}
        </ul>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-6 py-8 sm:px-10">
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl">{lmsText.coursesTitle}</h1>
          <p className="text-[0.9375rem] text-(--lms-sub)">{lmsText.coursesHint}</p>
        </header>
        <Suspense fallback={<p className="text-(--lms-sub)">…</p>}>
          <CourseList />
        </Suspense>
      </main>
    </>
  );
}

async function CourseList() {
  await requireLmsViewer();
  return (
    <ul className="flex max-w-4xl flex-col rounded-xl border border-(--lms-line) bg-white px-5">
      {DEMO_COURSES.map((c) => (
        <li key={c.id} className="border-b border-(--lms-line) last:border-0">
          <Link href={`/lms/courses/${c.id}`} className="flex flex-wrap items-center gap-2.5 py-4 hover:text-(--lms-accent)">
            <span className="rounded bg-(--lms-accent-soft) px-2 py-0.5 text-xs font-medium text-(--lms-accent)">{lmsText.courseKind}</span>
            <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700">{c.semester}</span>
            <span className="text-[1.0625rem] font-medium">
              {c.name} ({c.code})
            </span>
            <span className="text-sm text-(--lms-sub)">{c.professor}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
