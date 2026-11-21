import { Suspense } from "react";

import { getStudentExamFrame } from "@/lib/lms/student-exam-frame";

import { CourseMenu, courseExamHref } from "../lms/frame/course-menu";
import { PathBar } from "../lms/frame/path-bar";
import { LmsRail } from "../lms/frame/rail";
import { LmsTopBar } from "../lms/frame/top-bar";
import { lmsText } from "../lms/text";

// LMS 과목의 '시험'에서 응시 코드를 넣고 들어온 학생 응시 화면을 LMS 틀(위쪽 띠·과목 메뉴·경로 줄)로 감싼다.
// 교수 시험 화면(prof/exams/[examId]/layout.tsx)과 같은 모양이다. 화면 주소·서버 액션은 /exam 그대로다. 겉의 틀만 씌운다.
// 감쌀지는 lib/lms/student-exam-frame.ts가 정한다. 틀 조각이 화면(children)을 기다리게 하지 않도록 조각마다 따로 Suspense에 둔다.
export default function ExamLayout({ children }: LayoutProps<"/exam">) {
  return (
    <div className="flex flex-1 flex-col">
      <Suspense fallback={null}>
        <FrameTop />
      </Suspense>
      <div className="flex flex-1">
        <Suspense fallback={null}>
          <FrameSide />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">
          <Suspense fallback={null}>
            <FramePath />
          </Suspense>
          {children}
        </div>
      </div>
    </div>
  );
}

async function FrameTop() {
  return (await getStudentExamFrame()) ? <LmsTopBar /> : null;
}

async function FrameSide() {
  const frame = await getStudentExamFrame();
  if (!frame) return null;
  return (
    <>
      <LmsRail />
      <CourseMenu course={frame.course} examCurrent />
    </>
  );
}

async function FramePath() {
  const frame = await getStudentExamFrame();
  if (!frame) return null;
  const { course, examTitle } = frame;
  return (
    <PathBar
      parts={[`${course.name} (${course.code})`, lmsText.examTitle, examTitle]}
      back={{ href: courseExamHref(course), label: lmsText.backToCourseExams }}
    />
  );
}
