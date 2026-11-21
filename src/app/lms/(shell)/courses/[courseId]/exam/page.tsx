import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { examsInCourse, findCourse, newExamTitle, type DemoCourse } from "@/lib/lms/courses";
import { requireLmsViewer } from "@/lib/lms/viewer";
import { requireProfessor } from "@/lib/professor/read/auth";
import { listMyExams } from "@/lib/professor/read/exams";

import { NewExamForm } from "../../../../../prof/exams/new/new-exam-form";
import { PathBar } from "../../../../frame/path-bar";
import { lmsText } from "../../../../text";
import { CodeEnterForm } from "./code-enter-form";

// 학습활동의 '시험'. 교수는 이 과목의 시험 목록(줄마다 지금 할 일 버튼 하나)과 새 시험 만들기, 학생은 응시 코드 입력.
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
        {viewer.role === "professor" ? <ProfessorExams course={course} /> : <StudentEnter name={viewer.name} studentNo={viewer.studentNo} />}
      </div>
    </main>
  );
}

/** 교수 시험 화면으로 가는 주소: 작성 중·점검 중은 설정 화면, 그 뒤는 학생 목록(응시·채점). */
function examHref(e: { id: number; status: string }): string {
  return e.status === "draft" || e.status === "checking" ? `/prof/exams/${e.id}/setup` : `/prof/exams/${e.id}`;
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
              </tr>
            </thead>
            <tbody>
              {exams.map((e) => (
                <tr key={e.id} className="border-b border-(--lms-line)">
                  <td className="px-4 py-3">
                    <Link href={examHref(e)} className="font-medium hover:text-(--lms-accent) hover:underline">
                      {e.title}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-mono">{e.examCode}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={examHref(e)} className="inline-flex rounded-md bg-(--lms-accent) px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap text-white hover:brightness-110">
                      {lmsText.actions[e.status]} →
                    </Link>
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

function StudentEnter({ name, studentNo }: { name: string; studentNo: string }) {
  return (
    <section className="flex max-w-md flex-col gap-4 rounded-xl border border-(--lms-line) p-6">
      <h2>{lmsText.codeTitle}</h2>
      <p className="text-[0.9375rem] text-(--lms-sub)">{lmsText.codeHint}</p>
      <CodeEnterForm />
      <p className="text-sm text-(--lms-sub)">{lmsText.studentAs(name, studentNo)}</p>
    </section>
  );
}
