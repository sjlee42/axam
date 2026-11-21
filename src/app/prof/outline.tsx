"use client";

import { useEffect, useState } from "react";

import { profText } from "./text";

/** 칸의 윗변이 화면 위에서 이 거리(상단 바 56px + 건너뛸 때 남기는 여백)를 지나면 "지금 보는 칸"이다. globals.css의 scroll-margin-top 5rem과 맞춘다. */
const ACTIVE_LINE_PX = 96;

/** 시험 화면 왼쪽 목차의 틀 (넓은 화면에서 붙어 있다). 문항 설정·누수 점검·학생 목록이 같이 쓴다. */
export function OutlineNav({ children }: { children: React.ReactNode }) {
  return (
    <nav aria-label={profText.outlineLabel} className="hidden text-sm lg:sticky lg:top-20 lg:block lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
      <p className="eyebrow mb-2 px-2.5">{profText.outlineLabel}</p>
      <ol className="flex flex-col gap-0.5">{children}</ol>
    </nav>
  );
}

export type OutlineItem = { id: string; label: React.ReactNode; indent?: boolean };

/** 칸 이름만 늘어놓는 목차 (누수 점검·학생 목록). 누르면 그 칸으로 건너뛴다. */
export function SimpleOutline({ items }: { items: OutlineItem[] }) {
  const active = useActiveSection(items.map((i) => i.id));
  return (
    <OutlineNav>
      {items.map((i) => (
        <li key={i.id} className={i.indent ? "ml-3 border-l border-zinc-200 pl-1.5" : undefined}>
          <OutlineLink id={i.id} active={active}>
            {i.label}
          </OutlineLink>
        </li>
      ))}
    </OutlineNav>
  );
}

export function OutlineLink({ id, active, strong = false, children }: { id: string; active: string | null; strong?: boolean; children: React.ReactNode }) {
  const isActive = active === id;
  return (
    <a
      href={`#${id}`}
      aria-current={isActive ? "location" : undefined}
      className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 transition-colors ${
        isActive ? "bg-white font-medium text-ink shadow-surface" : `${strong ? "font-medium text-zinc-700" : "text-zinc-500"} hover:bg-white/70 hover:text-ink`
      }`}
    >
      {children}
    </a>
  );
}

/**
 * 지금 보는 칸: 화면 위 기준선(ACTIVE_LINE_PX)을 이미 지난 칸 가운데 문서 순서로 마지막 것.
 * 안쪽 칸(소문항)은 바깥 칸(문항) 안에 들어 있어서, 마지막 것을 고르면 안쪽 칸이 잡힌다.
 * 칸이 바뀌면(문항 추가·삭제) ids가 바뀌어 다시 본다.
 */
export function useActiveSection(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const idsKey = ids.join(" ");

  useEffect(() => {
    const targets = idsKey
      .split(" ")
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const passed = targets.filter((t) => t.getBoundingClientRect().top <= ACTIVE_LINE_PX);
      setActive((passed.at(-1) ?? targets[0]).id);
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [idsKey]);

  return active;
}
