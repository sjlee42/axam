import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";

import { isPositiveInt } from "../ids";
import { ProfessorAuthError, requireProfessor } from "../professor/read/auth";
import { must } from "../supabase/must";
import { courseFromCookie, frameCourseForExam, LMS_COURSE_COOKIE } from "./course-cookie";
import type { DemoCourse } from "./courses";

// 교수 시험 화면을 LMS 틀로 감쌀지 정한다 (prof/exams/[examId]/layout.tsx).
// LMS 과목 화면을 지나 왔고(쿠키), 그 시험이 그 과목에 들어 있을 때만 감싼다. 틀은 겉모양이라 못 정하면 감싸지 않는다.

export type ExamFrame = { course: DemoCourse; examTitle: string };

/** 틀 조각 여러 개가 같이 부르므로 요청마다 한 번만 읽는다. */
export const getExamFrame = cache(async (examIdParam: string): Promise<ExamFrame | null> => {
  const course = courseFromCookie((await cookies()).get(LMS_COURSE_COOKIE)?.value);
  const examId = Number(examIdParam);
  if (!course || !isPositiveInt(examId)) return null;
  try {
    const examTitle = await readExamTitle(examId);
    const framed = frameCourseForExam(course, examTitle);
    return framed && examTitle ? { course: framed, examTitle } : null;
  } catch (e) {
    // 로그인이 없거나 교수가 아니면 화면(page)이 알아서 안내한다. 그 밖의 오류는 기록만 하고 틀 없이 보인다.
    if (!(e instanceof ProfessorAuthError)) console.error("lms exam frame", e);
    return null;
  }
});

/** 교수 자기 시험의 제목 (RLS가 자기 시험만 보여 준다. 교수 번호로도 거른다). 없으면 null. */
async function readExamTitle(examId: number): Promise<string | null> {
  const professor = await requireProfessor();
  const row = must(
    await professor.client.from("exams").select("title").eq("id", examId).eq("professor_id", professor.professorId).maybeSingle(),
  );
  return row?.title ?? null;
}
