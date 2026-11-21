// 시연용 LMS에서 "지금 어느 과목 안에 있는지"를 기억하는 짧은 쿠키. next/*·server-only에 기대지 않는다.
// 과목 화면(/lms/courses/<id>...)을 지나면 심고, 교수 첫 화면·로그인·LMS 첫 화면에 오면 지운다 (src/proxy.ts).
// 교수 시험 화면(/prof/exams/<id>...)은 이 쿠키의 과목에 그 시험이 들어 있을 때만 LMS 틀로 감싼다.

import { examsInCourse, findCourse, type DemoCourse } from "./courses";

export const LMS_COURSE_COOKIE = "axam_lms_course";
/** 수업 하루 정도. 그 뒤에는 LMS를 다시 지나야 틀이 나온다. */
export const LMS_COURSE_COOKIE_MAX_AGE_SECONDS = 8 * 60 * 60;

/** 과목 id 모양. 쿠키 값은 브라우저에서 오므로 이 모양이 아니면 보지 않는다. */
const COURSE_ID = /^[a-z0-9-]{1,40}$/;
const COURSE_PATH = /^\/lms\/courses\/([^/]+)(?:\/|$)/;
/** 이 화면에 오면 과목 밖으로 나온 것으로 본다. */
const LEAVE_PATHS: ReadonlySet<string> = new Set(["/prof", "/prof/login", "/lms", "/lms/login"]);
/** Next 라우터가 링크를 미리 받을 때 붙이는 헤더. 미리 받기로는 쿠키를 바꾸지 않는다. */
const PREFETCH_HEADERS = ["next-router-prefetch", "next-router-segment-prefetch"] as const;

export type CourseCookieChange = { kind: "set"; courseId: string } | { kind: "clear" } | { kind: "keep" };

/** 쿠키 값 → 과목. 없거나 모르는 값이면 null. */
export function courseFromCookie(value: string | undefined): DemoCourse | null {
  if (!value || !COURSE_ID.test(value)) return null;
  return findCourse(value);
}

/** 이 주소로 오면 쿠키를 어떻게 할지. current는 지금 쿠키 값. 바뀌는 것이 없으면 keep. */
export function courseCookieChange(pathname: string, current: string | undefined): CourseCookieChange {
  if (LEAVE_PATHS.has(pathname)) return current ? { kind: "clear" } : { kind: "keep" };
  const courseId = COURSE_PATH.exec(pathname)?.[1];
  if (!courseId || !courseFromCookie(courseId) || courseId === current) return { kind: "keep" };
  return { kind: "set", courseId };
}

/** 시험 제목이 그 과목에 들어 있으면 그 과목 (LMS 틀로 감쌀 과목), 아니면 null. */
export function frameCourseForExam(course: DemoCourse | null, examTitle: string | null | undefined): DemoCourse | null {
  if (!course || !examTitle) return null;
  return examsInCourse(course, [{ title: examTitle }]).length > 0 ? course : null;
}

/** 링크 미리 받기 요청인지 (화면을 실제로 연 것이 아니다). */
export function isPrefetchRequest(headers: Pick<Headers, "has">): boolean {
  return PREFETCH_HEADERS.some((name) => headers.has(name));
}
