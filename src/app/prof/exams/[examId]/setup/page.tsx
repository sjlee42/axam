import { Suspense } from "react";

import { stepParamOf, viewingStep, type SearchParams } from "@/lib/professor/exam-steps-core";
import { getExamGlossary, getExamSetup, getMissingTranslations } from "@/lib/professor/read/setup";

import { NotFound, ProfBar, ProfLoading, professorOrProblem } from "../../../parts";
import { ExamHeader } from "../../../exam-header";
import { ContentTranslations } from "./content-translations";
import { ExamLanguages } from "./exam-languages";
import { ExamSequential } from "./exam-sequential";
import { MaterialsSection } from "./materials-section";
import { SetupForm } from "./setup-form";

/**
 * 이 화면의 서버 액션 한도 (Server Action은 그 화면 page의 값을 따른다). 가장 긴 것은 [번역 만들기]:
 * 개념어 대응표를 처음 뽑을 때 Claude 한 번(최대 GLOSSARY_TIMEOUT_MS 240초) + 문항 번역(영어·중국어 동시, 최대 30초) + 근거 자료 받기·DB.
 * 300초는 Vercel Hobby의 최대다. [AI로 나누기]는 Claude 한 번(최대 30초)이라 이 안에 든다.
 */
export const maxDuration = 300;

// S1 교수 설정: 시험 제목·시간, 문항·소문항·분량, 소문항마다 묶음, 채점 기준 항목, 공통 확인 질문.
// 상태 버튼과 근거 자료 PDF도 이 화면에 있다. 시험ID는 학생 목록 화면에서 보고 바꾼다.
export default function SetupPage({ params, searchParams }: PageProps<"/prof/exams/[examId]/setup">) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
        <Setup params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Setup({ params, searchParams }: { params: Promise<{ examId: string }>; searchParams: Promise<SearchParams> }) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const examId = Number((await params).examId);
  const setup = await getExamSetup(professor, examId);
  if (!setup) return <NotFound name={professor.name} />;
  // 문항 번역은 준비 완료에서, 켠 응시 외국어가 있을 때만 만든다 (응시가 열리면 DB가 잠근다)
  const offered = setup.exam.foreignLanguages;
  const ready = setup.exam.status === "ready" && offered.length > 0;
  const viewing = viewingStep("setup", setup.exam.status, stepParamOf(await searchParams));
  const [missing, glossary] = ready ? await Promise.all([getMissingTranslations(professor, setup.doc), getExamGlossary(professor, examId)]) : [null, null];

  return (
    <>
      <ProfBar name={professor.name} />
      <ExamHeader examId={setup.exam.id} title={setup.doc.title} status={setup.exam.status} viewing={viewing} />
      <div className="page">
        {/* 상태가 바뀌면(버튼 → refresh) 화면 상태를 새로 시작한다: 잠금·버튼·작업 시간 기록이 새 상태를 따른다. */}
        <SetupForm
          key={setup.exam.status}
          examId={setup.exam.id}
          status={setup.exam.status}
          initial={setup.doc}
          rules={setup.rules}
          unfinishedAttempts={setup.unfinishedAttempts}
          readyStep={viewing === "ready"}
          hasTranslations={missing !== null}
        >
          <ExamLanguages examId={setup.exam.id} status={setup.exam.status} offered={offered} />
          <ExamSequential examId={setup.exam.id} status={setup.exam.status} on={setup.exam.sequential} />
          {missing && <ContentTranslations examId={setup.exam.id} offered={offered} missing={missing} glossary={glossary} />}
          <MaterialsSection examId={setup.exam.id} materials={setup.materials} editable={setup.exam.status === "draft"} />
        </SetupForm>
      </div>
    </>
  );
}
