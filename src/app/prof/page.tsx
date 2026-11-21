import Link from "next/link";
import { Suspense } from "react";

import { listMyExams } from "@/lib/professor/read/exams";

import { ProfBar, ProfLoading, professorOrProblem } from "./parts";
import { profText } from "./text";

// 교수 첫 화면: 내 시험 목록. 로그인 쿠키를 읽으므로 Suspense 안에서 그린다 (cacheComponents).
export default function ProfessorHome() {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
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
    <>
      <ProfBar name={professor.name} />
      <div className="page max-w-3xl">
        <header className="page-header items-center">
          <h1>{profText.examsTitle}</h1>
          <Link href="/prof/exams/new" className="btn btn-primary">
            {profText.newExam}
          </Link>
        </header>
        {exams.length === 0 ? (
          <p className="card text-zinc-500">{profText.noExams}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {exams.map((e) => (
              <li key={e.id}>
                <Link
                  href={e.status === "draft" || e.status === "checking" ? `/prof/exams/${e.id}/setup` : `/prof/exams/${e.id}`}
                  className="card flex items-center justify-between gap-4 py-4 hover:border-zinc-400"
                >
                  <span className="font-medium">{e.title}</span>
                  <span className="badge">{profText.examStatus[e.status]}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
