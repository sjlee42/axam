import "../lms.css";

import type { DemoCourse } from "@/lib/lms/courses";

import { lmsText } from "../text";
import { MenuLink } from "./menu-link";

// LMS 틀의 왼쪽 과목 메뉴. 학교 LMS처럼 강의정보·성적·학습활동이 있지만, 시연에서 눌리는 것은 학습활동의 '시험' 하나다.
// LMS 과목 화면과, LMS에서 들어온 교수 시험 화면이 같이 쓴다.

const m = lmsText.courseMenu;

/** 과목 화면 주소의 앞부분. */
export const courseBase = (course: DemoCourse): string => `/lms/courses/${course.id}`;
/** 그 과목의 시험 목록 주소. */
export const courseExamHref = (course: DemoCourse): string => `${courseBase(course)}/exam`;

/** examCurrent: 주소가 /prof여도 '시험'을 지금 보고 있는 메뉴로 칠한다. */
export function CourseMenu({ course, examCurrent }: { course: DemoCourse; examCurrent?: boolean }) {
  return (
    <aside className="lms hidden w-64 shrink-0 border-r border-(--lms-line) bg-(--lms-menu) text-[0.9375rem] text-(--lms-ink) lg:block">
      <MenuLink href={courseBase(course)} exact className="block truncate border-b border-(--lms-line) px-6 py-4 font-bold">
        {course.name} ({course.code})
      </MenuLink>
      <Dead bold>{m.info}</Dead>
      <Dead bold>{m.grades}</Dead>
      {m.gradesSub.map((s) => (
        <Dead key={s} sub>
          {s}
        </Dead>
      ))}
      <Dead bold>{m.notify}</Dead>
      <Dead bold>{m.etc}</Dead>
      <p className="mt-4 px-6 text-sm font-semibold text-(--lms-sub)">{m.activities}</p>
      <ul className="mt-1 flex flex-col">
        <li>
          <Dead activity>{m.board}</Dead>
        </li>
        <li>
          <Dead activity>{m.assignment}</Dead>
        </li>
        <li>
          <MenuLink
            href={courseExamHref(course)}
            current={examCurrent || undefined}
            className="flex items-center gap-2.5 px-6 py-2 font-semibold text-(--lms-accent)"
          >
            <Dot className="bg-(--lms-accent)" />
            {m.exam}
          </MenuLink>
        </li>
        <li>
          <Dead activity>{m.video}</Dead>
        </li>
      </ul>
      <p className="mt-4 px-6 pb-6 text-sm font-semibold text-(--lms-sub)">{m.advanced}</p>
    </aside>
  );
}

/** 눌러도 아무 일이 없는 메뉴 줄. */
function Dead({ children, bold, sub, activity }: { children: React.ReactNode; bold?: boolean; sub?: boolean; activity?: boolean }) {
  const shape = bold ? "block border-b border-(--lms-line) px-6 py-3.5 font-bold" : sub ? "block px-10 py-2 text-(--lms-sub)" : "flex items-center gap-2.5 px-6 py-2 text-(--lms-sub)";
  return (
    <span title={lmsText.deadHint} className={`cursor-default ${shape}`}>
      {activity && <Dot className="bg-zinc-400" />}
      {children}
    </span>
  );
}

function Dot({ className }: { className: string }) {
  return <span className={`size-3.5 shrink-0 rounded ${className}`} aria-hidden />;
}
