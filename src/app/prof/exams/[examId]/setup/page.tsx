import Link from "next/link";
import { Suspense } from "react";

import { getExamGlossary, getExamSetup, getMissingTranslations } from "@/lib/professor/read";

import { NotFound, professorOrProblem } from "../../../parts";
import { profText } from "../../../text";
import { ContentTranslations } from "./content-translations";
import { MaterialsSection } from "./materials-section";
import { SetupForm } from "./setup-form";

/**
 * 이 화면의 서버 액션 한도 (Server Action은 그 화면 page의 값을 따른다). 가장 긴 것은 [번역 만들기]:
 * 개념어 대응표를 처음 뽑을 때 Claude 한 번(최대 GLOSSARY_TIMEOUT_MS 240초) + 문항 번역(영어·중국어 동시, 최대 30초) + 근거 자료 받기·DB.
 * 300초는 Vercel Hobby의 최대다. [AI로 나누기]는 Claude 한 번(최대 30초)이라 이 안에 든다.
 */
export const maxDuration = 300;

// S1 교수 설정 (구현순서 C-2 "S1 최소"): 시험 제목·시간, 문항·소문항·분량, 소문항마다 묶음, 채점 기준 항목, 공통 확인 질문.
// 상태 버튼과 근거 자료 PDF도 이 화면에 있다. 시험ID는 학생 목록 화면에서 보고 바꾼다.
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
  // 문항 번역은 준비 완료에서 만든다 (응시가 열리면 DB가 잠근다)
  const ready = setup.exam.status === "ready";
  const [missing, glossary] = ready ? await Promise.all([getMissingTranslations(professor, setup.doc), getExamGlossary(professor, examId)]) : [null, null];

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-10">
      <nav className="flex gap-4 text-sm text-zinc-600">
        <Link href="/prof" className="hover:underline">
          {profText.backToExams}
        </Link>
        <Link href={`/prof/exams/${examId}`} className="hover:underline">
          {profText.rosterLink}
        </Link>
        <Link href={`/prof/exams/${examId}/leak-check`} className="hover:underline">
          {profText.leakCheckLink}
        </Link>
      </nav>
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-semibold">{profText.setupTitle}</h1>
        <span className="text-sm text-zinc-500">{profText.examStatus[setup.exam.status]}</span>
      </header>
      {/* 상태가 바뀌면(버튼 → refresh) 화면 상태를 새로 시작한다: 잠금·버튼·작업 시간 기록이 새 상태를 따른다. */}
      <SetupForm
        key={setup.exam.status}
        examId={setup.exam.id}
        status={setup.exam.status}
        initial={setup.doc}
        rules={setup.rules}
        unfinishedAttempts={setup.unfinishedAttempts}
      >
        {missing && <ContentTranslations examId={setup.exam.id} missing={missing} glossary={glossary} />}
        <MaterialsSection examId={setup.exam.id} materials={setup.materials} editable={setup.exam.status === "draft"} />
      </SetupForm>
    </div>
  );
}
