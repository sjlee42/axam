import { Suspense } from "react";

import { getExamFrame } from "@/lib/lms/exam-frame";

import { CourseMenu, courseExamHref } from "../../../lms/frame/course-menu";
import { PathBar } from "../../../lms/frame/path-bar";
import { LmsRail } from "../../../lms/frame/rail";
import { LmsTopBar } from "../../../lms/frame/top-bar";
import { lmsText } from "../../../lms/text";

type FrameProps = { params: Promise<{ examId: string }> };

// LMS 과목 화면에서 들어온 교수 시험 화면(문항 설정·누수 점검·학생 목록·답안지·자료)을 LMS 틀(위쪽 띠·과목 메뉴·경로 줄)로 감싼다.
// 화면 주소·서버 액션은 /prof 그대로다. 겉의 틀만 씌운다. 감쌀지는 lib/lms/exam-frame.ts가 정한다 (LMS 과목 쿠키 + 그 과목의 시험인지).
// /prof로 바로 들어오면 틀 조각이 모두 비어 지금 화면 그대로 보인다. 틀 조각이 화면(children)을 기다리게 하지 않도록 조각마다 따로 Suspense에 둔다.
export default function ProfExamLayout({ children, params }: LayoutProps<"/prof/exams/[examId]">) {
  return (
    <div className="flex flex-1 flex-col">
      <Suspense fallback={null}>
        <FrameTop params={params} />
      </Suspense>
      <div className="flex flex-1">
        <Suspense fallback={null}>
          <FrameSide params={params} />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">
          <Suspense fallback={null}>
            <FramePath params={params} />
          </Suspense>
          {children}
        </div>
      </div>
    </div>
  );
}

async function FrameTop({ params }: FrameProps) {
  const frame = await getExamFrame((await params).examId);
  return frame ? <LmsTopBar /> : null;
}

async function FrameSide({ params }: FrameProps) {
  const frame = await getExamFrame((await params).examId);
  if (!frame) return null;
  return (
    <>
      <LmsRail />
      <CourseMenu course={frame.course} examCurrent />
    </>
  );
}

async function FramePath({ params }: FrameProps) {
  const frame = await getExamFrame((await params).examId);
  if (!frame) return null;
  const { course, examTitle } = frame;
  return (
    <PathBar
      parts={[`${course.name} (${course.code})`, lmsText.examTitle, examTitle]}
      back={{ href: courseExamHref(course), label: lmsText.backToCourseExams }}
    />
  );
}
