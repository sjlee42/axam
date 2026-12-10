import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { demoActive } from "@/lib/demo/config";
import { examsInCourse, findCourse, newExamTitle, type DemoCourse } from "@/lib/lms/courses";
import { examHomeHref } from "@/lib/professor/exam-steps-core";
import { requireLmsViewer } from "@/lib/lms/viewer";
import { requireProfessor } from "@/lib/professor/read/auth";
import { listMyExams } from "@/lib/professor/read/exams";

import { DeleteExamButton } from "../../../../../prof/delete-exam-button";
import { NewExamForm } from "../../../../../prof/exams/new/new-exam-form";
import { PathBar } from "../../../../frame/path-bar";
import { lmsText } from "../../../../text";
import { CodeEnterForm } from "./code-enter-form";

// 학습활동의 '시험'. 교수는 이 과목의 시험 목록(줄마다 지금 할 일 버튼과 지우기 버튼)과 새 시험 만들기, 학생은 응시 코드 입력.
export default function CourseExamPage({ params }: { params: Promise<{ courseId: string }> }) {
  return (
    <Suspense fallback={<p className="p-10 text-(--lms-sub)">…</p>}>
      <ExamActivity params={params} />
    </Suspense>
  );
}

async function ExamActivity({ params }: { params: Promise<{ courseId: string }> }) {
  const viewer = await requireLmsViewer();
  const course = findCourse((await params).courseId);
  if (!course) notFound();
  return (
    <main className="flex flex-col">
      <PathBar parts={[`${course.name} (${course.code})`, lmsText.examTitle]} />
      <div className="flex max-w-5xl flex-col gap-8 px-8 py-8">
        <h1 className="text-2xl">{lmsText.examTitle}</h1>
        {viewer.role === "professor" ? <ProfessorExams course={course} /> : <StudentEnter course={course} name={viewer.name} studentNo={viewer.studentNo} />}
      </div>
    </main>
  );
}

async function ProfessorExams({ course }: { course: DemoCourse }) {
  const exams = examsInCourse(course, await listMyExams(await requireProfessor()));
  return (
    <>
      {exams.length === 0 ? (
        <p className="rounded-lg border border-(--lms-line) px-5 py-4 text-[0.9375rem] text-(--lms-sub)">{lmsText.noExams}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-[0.9375rem]">
            <thead>
              <tr className="border-y-2 border-t-(--lms-line) border-b-(--lms-ink) bg-zinc-50 text-left">
                <th className="px-4 py-3 font-semibold">{lmsText.examColTitle}</th>
                <th className="px-4 py-3 font-semibold">{lmsText.examColCode}</th>
                <th className="px-4 py-3 text-right font-semibold">{lmsText.examColAction}</th>
                <th className="w-px px-4 py-3 text-center font-semibold whitespace-nowrap">{lmsText.examColDelete}</th>
              </tr>
            </thead>
            <tbody>
              {exams.map((e) => (
                <tr key={e.id} className="border-b border-(--lms-line)">
                  <td className="px-4 py-3">
                    <Link href={examHomeHref(e)} className="font-medium hover:text-(--lms-accent) hover:underline">
                      {e.title}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-mono">{e.examCode}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={examHomeHref(e)} className="inline-flex rounded-md bg-(--lms-accent) px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap text-white hover:brightness-110">
                      {lmsText.actions[e.status]} →
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <DeleteExamButton examId={e.id} title={e.title} locked={e.hasAttemptRecords} after="refresh" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section className="flex max-w-xl flex-col gap-3 rounded-xl border border-(--lms-line) p-6">
        <h2>{lmsText.newExamTitle}</h2>
        <p className="text-sm text-(--lms-sub)">{lmsText.newExamHint}</p>
        <NewExamForm defaultTitle={newExamTitle(course)} />
      </section>
    </>
  );
}

function StudentEnter({ course, name, studentNo }: { course: DemoCourse; name: string; studentNo: string }) {
  if (demoActive()) return <DemoStudentEnter course={course} />;
  return (
    <section className="flex max-w-md flex-col gap-4 rounded-xl border border-(--lms-line) p-6">
      <h2>{lmsText.codeTitle}</h2>
      <p className="text-[0.9375rem] text-(--lms-sub)">{lmsText.codeHint}</p>
      <CodeEnterForm />
      <p className="text-sm text-(--lms-sub)">{lmsText.studentAs(name, studentNo)}</p>
    </section>
  );
}

/** 공개 데모: 응시 코드 없이 데모 시험으로 들어간다. 데모 시험은 노동경제학에만 있다. */
function DemoStudentEnter({ course }: { course: DemoCourse }) {
  const hasDemo = course.id === "labor-econ";
  return (
    <section className="flex max-w-md flex-col gap-4 rounded-xl border border-(--lms-line) p-6">
      <h2>{lmsText.codeTitle}</h2>
      {hasDemo ? (
        <>
          <p className="text-[0.9375rem] text-(--lms-sub)">데모에서는 응시 코드 없이 들어갑니다. 가상 학생이 시험을 보던 중간 화면을 보여 줍니다.</p>
          <Link href="/exam" className="rounded-lg bg-(--lms-accent) py-3 text-center text-base font-semibold text-white hover:brightness-110">
            데모 시험 들어가기 →
          </Link>
        </>
      ) : (
        <p className="text-[0.9375rem] text-(--lms-sub)">데모 시험은 노동경제학 과목에 있습니다.</p>
      )}
    </section>
  );
}
