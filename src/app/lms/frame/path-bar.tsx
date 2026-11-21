import "../lms.css";

import Link from "next/link";

import { lmsText } from "../text";

type PathBarProps = {
  /** 경로 조각 (예: 과목 이름 / 시험 / 시험 제목). */
  parts: readonly string[];
  /** 돌아가기 링크. 없으면 경로만 보인다. */
  back?: { href: string; label: string };
};

/** LMS 틀 안쪽 맨 위의 경로 줄. */
export function PathBar({ parts, back }: PathBarProps) {
  return (
    <nav
      aria-label={lmsText.pathLabel}
      className="lms flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-(--lms-line) bg-white px-8 py-4 text-sm text-(--lms-sub)"
    >
      <p className="min-w-0">{parts.join(" / ")}</p>
      {back && (
        <Link href={back.href} className="font-medium whitespace-nowrap text-(--lms-accent) hover:underline">
          {back.label}
        </Link>
      )}
    </nav>
  );
}
