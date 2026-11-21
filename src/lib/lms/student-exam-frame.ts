import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";

import { readEnteredExamTitle } from "../student/exam-title";
import { courseFromCookie, frameCourseForExam, LMS_COURSE_COOKIE } from "./course-cookie";
import type { ExamFrame } from "./exam-frame";

// 학생 응시 화면(/exam)을 LMS 틀로 감쌀지 정한다 (exam/layout.tsx). 교수 쪽 exam-frame.ts와 같은 규칙이다:
// LMS 과목 화면을 지나 왔고(쿠키), 응시 중인 시험이 그 과목에 들어 있을 때만 감싼다. 틀은 겉모양이라 못 정하면 감싸지 않는다.

/** 틀 조각 여러 개가 같이 부르므로 요청마다 한 번만 읽는다. */
export const getStudentExamFrame = cache(async (): Promise<ExamFrame | null> => {
  const course = courseFromCookie((await cookies()).get(LMS_COURSE_COOKIE)?.value);
  if (!course) return null;
  try {
    const examTitle = await readEnteredExamTitle();
    const framed = frameCourseForExam(course, examTitle);
    return framed && examTitle ? { course: framed, examTitle } : null;
  } catch (e) {
    console.error("lms student exam frame", e);
    return null;
  }
});
