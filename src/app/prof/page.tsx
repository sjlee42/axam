import Link from "next/link";
import { Suspense } from "react";

import { listMyExams } from "@/lib/professor/read";

import { LogoutButton, professorOrProblem } from "./parts";
import { profText } from "./text";

// 교수 첫 화면: 내 시험 목록. 로그인 쿠키를 읽으므로 Suspense 안에서 그린다 (cacheComponents).
export default function ProfessorHome() {
  return (
    <main className="flex flex-1 flex-col bg-zinc-50">
      <Suspense fallback={<p className="p-8 text-zinc-500">…</p>}>
        <ExamList />
      </Suspense>
    </main>
  );
}

async function ExamList() {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const exams = await listMyExams(professor);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{profText.examsTitle}</h1>
        <div className="flex items-center gap-3 text-sm text-zinc-600">
          <Link href="/prof/exams/new" className="rounded-md bg-zinc-900 px-3 py-1 font-medium text-white hover:bg-zinc-700">
            {profText.newExam}
          </Link>
          <span>{professor.name}</span>
          <LogoutButton />
        </div>
      </header>
      {exams.length === 0 ? (
        <p className="text-zinc-500">{profText.noExams}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {exams.map((e) => (
            <li key={e.id}>
              <Link
                href={e.status === "draft" || e.status === "checking" ? `/prof/exams/${e.id}/setup` : `/prof/exams/${e.id}`}
                className="flex items-center justify-between rounded-lg border border-zinc-200 bg-white px-5 py-4 hover:border-zinc-400"
              >
                <span className="font-medium">{e.title}</span>
                <span className="text-sm text-zinc-500">{profText.examStatus[e.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
