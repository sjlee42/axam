import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { findCourse } from "@/lib/lms/courses";
import { requireLmsViewer } from "@/lib/lms/viewer";

import { lmsText } from "../../../text";

// 과목 첫 화면: 환영 띠 + 강좌 개요. 강좌 개요의 칸은 '시험'만 눌린다.
export default function CourseHome({ params }: { params: Promise<{ courseId: string }> }) {
  return (
    <Suspense fallback={<p className="p-10 text-(--lms-sub)">…</p>}>
      <Home params={params} />
    </Suspense>
  );
}

async function Home({ params }: { params: Promise<{ courseId: string }> }) {
  await requireLmsViewer();
  const course = findCourse((await params).courseId);
  if (!course) notFound();
  return (
    <main className="flex flex-col">
      <p className="border-b border-(--lms-line) px-8 py-4 text-sm text-(--lms-sub)">
        {course.name} ({course.code}) · {course.professor}
      </p>
      <section className="bg-(--lms-banner) px-8 py-12 sm:px-12">
        <h1 className="text-[1.75rem] text-balance">{lmsText.welcome(course.name, course.code)}</h1>
        <p className="mt-2 text-[0.9375rem] text-(--lms-sub)">{course.professor}</p>
      </section>
      <section className="m-6 rounded-xl border border-(--lms-line) p-6 sm:m-8">
        <h2>{lmsText.overviewTitle}</h2>
        <ul className="mt-5 flex flex-wrap gap-8">
          {lmsText.overviewTiles.map((t) => (
            <li key={t} title={lmsText.deadHint} className="flex w-20 cursor-default flex-col items-center gap-2 text-sm text-(--lms-sub)">
              <span className="size-12 rounded-xl bg-zinc-200" aria-hidden />
              {t}
            </li>
          ))}
          <li>
            <Link href={`/lms/courses/${course.id}/exam`} className="flex w-20 flex-col items-center gap-2 text-sm font-semibold text-(--lms-accent)">
              <span className="size-12 rounded-xl bg-(--lms-accent)" aria-hidden />
              {lmsText.courseMenu.exam}
            </Link>
          </li>
        </ul>
      </section>
    </main>
  );
}
