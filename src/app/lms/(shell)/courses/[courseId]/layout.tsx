import { notFound } from "next/navigation";
import { Suspense } from "react";

import { findCourse } from "@/lib/lms/courses";

import { CourseMenu } from "../../../frame/course-menu";

// 과목 화면의 왼쪽 과목 메뉴 (lms/frame/course-menu.tsx. LMS에서 들어온 교수 시험 화면도 같이 쓴다).
export default function CourseLayout({ children, params }: { children: React.ReactNode; params: Promise<{ courseId: string }> }) {
  return (
    <>
      <Suspense fallback={<aside className="w-64 shrink-0 bg-(--lms-menu)" />}>
        <CourseMenuFor params={params} />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </>
  );
}

async function CourseMenuFor({ params }: { params: Promise<{ courseId: string }> }) {
  const course = findCourse((await params).courseId);
  if (!course) notFound();
  return <CourseMenu course={course} />;
}
