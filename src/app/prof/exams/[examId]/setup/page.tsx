import Link from "next/link";
import { Suspense } from "react";

import { getExamSetup } from "@/lib/professor/read";

import { NotFound, professorOrProblem } from "../../../parts";
import { profText } from "../../../text";
import { SetupForm } from "./setup-form";

// S1 교수 설정 (구현순서 C-2 "S1 최소"): 시험 제목·시간, 문항·소문항·분량, 소문항마다 묶음, 채점 기준 항목, 공통 확인 질문.
// 근거 자료 올리기, 응시 코드 발급, 상태 버튼은 같은 화면에 이어서 붙인다.
export default function SetupPage({ params }: PageProps<"/prof/exams/[examId]/setup">) {
  return (
    <main className="flex flex-1 flex-col bg-zinc-50">
      <Suspense fallback={<p className="p-8 text-zinc-500">…</p>}>
        <Setup params={params} />
      </Suspense>
    </main>
  );
}

async function Setup({ params }: { params: Promise<{ examId: string }> }) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const examId = Number((await params).examId);
  const setup = await getExamSetup(professor, examId);
  if (!setup) return <NotFound />;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-10">
      <nav className="flex gap-4 text-sm text-zinc-600">
        <Link href="/prof" className="hover:underline">
          {profText.backToExams}
        </Link>
        <Link href={`/prof/exams/${examId}`} className="hover:underline">
          {profText.rosterLink}
        </Link>
      </nav>
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-semibold">{profText.setupTitle}</h1>
        <span className="text-sm text-zinc-500">{profText.examStatus[setup.exam.status]}</span>
      </header>
      <SetupForm examId={setup.exam.id} status={setup.exam.status} initial={setup.doc} rules={setup.rules} />
    </div>
  );
}
