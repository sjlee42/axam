import "../lms.css";

import { lmsText } from "../text";

/** LMS 틀의 왼쪽 아이콘 줄. 시연에서는 눌러도 아무 일이 없다. */
export function LmsRail() {
  return (
    <nav aria-label={lmsText.deadHint} className="lms hidden w-[72px] shrink-0 flex-col items-center gap-5 bg-(--lms-rail) py-6 text-white/90 md:flex">
      {lmsText.rail.map((label) => (
        <span key={label} title={lmsText.deadHint} className="flex cursor-default flex-col items-center gap-1 text-[0.6875rem] font-medium">
          <span className="size-5 rounded-full border-2 border-white/80" aria-hidden />
          {label}
        </span>
      ))}
    </nav>
  );
}
