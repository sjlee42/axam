import "../lms.css";

import Link from "next/link";
import { Suspense } from "react";

import { getLmsViewer } from "@/lib/lms/viewer";

import { lmsLogoutAction } from "../actions";
import { lmsText } from "../text";

// LMS 틀의 위쪽 띠: 이름·로그아웃. LMS 화면과, LMS에서 들어온 교수 시험 화면이 같이 쓴다.
// 로그인 확인은 화면마다 따로 한다. 위쪽 띠는 이름만 보여 주므로 로그인이 없으면 비워 둔다.
export function LmsTopBar() {
  return (
    <header className="lms flex h-16 items-center justify-between gap-4 bg-(--lms-top) px-5 text-(--lms-top-ink)">
      <Link href="/lms" className="flex items-center gap-3">
        <span className="text-xl font-bold tracking-tight">{lmsText.brand}</span>
        <span className="rounded border border-white/40 px-2 py-0.5 text-xs font-medium">{lmsText.demoChip}</span>
      </Link>
      <Suspense fallback={null}>
        <ViewerBox />
      </Suspense>
    </header>
  );
}

async function ViewerBox() {
  const viewer = await getLmsViewer();
  if (!viewer) return null;
  return (
    <div className="flex items-center gap-3 text-[0.9375rem]">
      <span className="font-medium">{viewer.name}</span>
      <span className="rounded bg-white/15 px-2 py-0.5 text-xs">{lmsText.roles[viewer.role]}</span>
      <form action={lmsLogoutAction}>
        <button type="submit" className="cursor-pointer rounded-md bg-white/20 px-3 py-1.5 text-sm font-medium hover:bg-white/30">
          {lmsText.logout}
        </button>
      </form>
    </div>
  );
}
