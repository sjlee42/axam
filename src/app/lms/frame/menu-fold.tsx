"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";

import { lmsText } from "../text";

type MenuFoldProps = {
  /** 주소와 상관없이 시험 화면으로 본다 (LMS에서 들어온 교수 시험 화면은 주소가 /prof라서 따로 알려 준다). */
  examScreen?: boolean;
  children: React.ReactNode;
};

/** 과목의 시험 목록 주소인지 (/lms/courses/<id>/exam). */
const isCourseExamPath = (pathname: string): boolean => /^\/lms\/courses\/[^/]+\/exam(\/|$)/.test(pathname);

/**
 * 과목 메뉴를 접고 펴는 틀. 시험 화면은 표·설정 칸이 넓어야 해서 메뉴를 접은 채로 들어가고, 다른 과목 화면은 편 채로 둔다.
 * 화면을 옮길 때마다 그 화면의 기본값으로 돌아간다 (강좌 개요에서 '시험'을 누르면 접힌다).
 */
export function MenuFold({ examScreen, children }: MenuFoldProps) {
  const pathname = usePathname();
  const openByDefault = !(examScreen || isCourseExamPath(pathname));
  const [state, setState] = useState({ pathname, open: openByDefault });
  // 주소가 바뀌면 렌더 중에 기본값으로 되돌린다 (effect로 하면 편 채로 한 번 그려졌다가 접힌다).
  if (state.pathname !== pathname) setState({ pathname, open: openByDefault });
  const open = state.pathname === pathname ? state.open : openByDefault;
  const toggle = () => setState({ pathname, open: !open });

  if (!open) {
    return (
      <aside className="lms hidden w-12 shrink-0 flex-col items-center border-r border-(--lms-line) bg-(--lms-menu) pt-3 lg:flex">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={false}
          aria-label={lmsText.menuOpen}
          title={lmsText.menuOpen}
          className="rounded-md px-2 py-1 text-lg text-(--lms-sub) hover:bg-white hover:text-(--lms-ink)"
        >
          <span aria-hidden>»</span>
        </button>
      </aside>
    );
  }
  return (
    <aside className="lms relative hidden w-64 shrink-0 border-r border-(--lms-line) bg-(--lms-menu) text-[0.9375rem] text-(--lms-ink) lg:block">
      {children}
      <button
        type="button"
        onClick={toggle}
        aria-expanded
        aria-label={lmsText.menuClose}
        title={lmsText.menuClose}
        className="absolute top-3 right-2 rounded-md px-2 py-0.5 text-lg text-(--lms-sub) hover:bg-white hover:text-(--lms-ink)"
      >
        <span aria-hidden>«</span>
      </button>
    </aside>
  );
}
