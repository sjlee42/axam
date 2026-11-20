import Link from "next/link";
import { Suspense } from "react";

import { professorOrProblem } from "../../parts";
import { profText } from "../../text";
import { NewExamForm } from "./new-exam-form";

// 새 시험 만들기: 제목·시험ID·시험 시간만 받고, 문항은 설정 화면에서 넣는다. 시험이 하나도 없는 교수는 로그인하면 바로 여기로 온다.
export default function NewExamPage() {
  return (
    <main className="flex flex-1 flex-col bg-zinc-50">
      <Suspense fallback={<p className="p-8 text-zinc-500">…</p>}>
        <NewExam />
      </Suspense>
    </main>
  );
}

async function NewExam() {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-10">
      <Link href="/prof" className="text-sm text-zinc-600 hover:underline">
        {profText.backToExams}
      </Link>
      <h1 className="text-2xl font-semibold">{profText.newExamTitle}</h1>
      <NewExamForm />
    </div>
  );
}
