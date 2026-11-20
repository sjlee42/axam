import Link from "next/link";
import { Suspense } from "react";

import { ProfBar, ProfLoading, professorOrProblem } from "../../parts";
import { profText } from "../../text";
import { NewExamForm } from "./new-exam-form";

// 새 시험 만들기: 제목·시험ID·시험 시간만 받고, 문항은 설정 화면에서 넣는다. 시험이 하나도 없는 교수는 로그인하면 바로 여기로 온다.
export default function NewExamPage() {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
        <NewExam />
      </Suspense>
    </main>
  );
}

async function NewExam() {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  return (
    <>
      <ProfBar name={professor.name} />
      <div className="page max-w-xl">
        <nav className="subnav">
          <Link href="/prof">{profText.backToExams}</Link>
        </nav>
        <h1>{profText.newExamTitle}</h1>
        <div className="card">
          <NewExamForm />
        </div>
      </div>
    </>
  );
}
