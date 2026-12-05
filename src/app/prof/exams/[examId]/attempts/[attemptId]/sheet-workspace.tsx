"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { clampSubIndex, sheetShortcut } from "@/lib/professor/sheet-nav-core";

import { profText } from "../../../../text";
import { unsavedScores } from "./score-form";

export type SheetSubItem = {
  subquestionId: number;
  label: string;
};

type ViewMode = "all" | "single";

type WorkspaceContextValue = {
  items: SheetSubItem[];
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  activeIndex: number;
  activeSubId: number | null;
  selectIndex: (index: number, opts?: { focusScore?: boolean; scroll?: boolean }) => void;
  selectBySubId: (subquestionId: number, opts?: { focusScore?: boolean; scroll?: boolean }) => void;
  registerScoreFocus: (fn: ((subquestionId: number) => void) | null) => void;
  registerSaveNext: (fn: (() => void) | null) => void;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

/**
 * 답안지 채점 작업 공간: [전체 보기 | 한 소문항씩] 전환과 키보드 단축키(J/K·1~9 소문항, [/] 학생, Ctrl/⌘+Enter 저장·다음).
 * 소문항이 숨겨져도 DOM은 유지해(hidden) 열어 둔 기준 카드·AI 대화가 사라지지 않는다.
 */
export function SheetWorkspaceProvider({
  examId,
  prevAttemptId,
  nextAttemptId,
  items,
  children,
}: {
  examId: number;
  prevAttemptId: number | null;
  nextAttemptId: number | null;
  items: SheetSubItem[];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [viewMode, setViewMode] = useState<ViewMode>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const focusScoreRef = useRef<((subquestionId: number) => void) | null>(null);
  const saveNextRef = useRef<(() => void) | null>(null);
  const viewModeRef = useRef(viewMode);
  const activeIndexRef = useRef(activeIndex);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  const selectIndex = useCallback(
    (index: number, opts?: { focusScore?: boolean; scroll?: boolean }) => {
      if (items.length === 0) return;
      const next = clampSubIndex(index, items.length);
      setActiveIndex(next);
      const subId = items[next]?.subquestionId;
      if (subId === undefined) return;
      if (opts?.focusScore) focusScoreRef.current?.(subId);
      if (opts?.scroll !== false && viewModeRef.current === "all") {
        document.getElementById(`sq-${subId}`)?.scrollIntoView({ block: "start" });
      }
    },
    [items],
  );

  const selectBySubId = useCallback(
    (subquestionId: number, opts?: { focusScore?: boolean; scroll?: boolean }) => {
      const idx = items.findIndex((it) => it.subquestionId === subquestionId);
      if (idx >= 0) selectIndex(idx, opts);
    },
    [items, selectIndex],
  );

  const registerScoreFocus = useCallback((fn: ((subquestionId: number) => void) | null) => {
    focusScoreRef.current = fn;
  }, []);

  const registerSaveNext = useCallback((fn: (() => void) | null) => {
    saveNextRef.current = fn;
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = sheetShortcut(
        {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          inInput: isEditableTarget(e.target),
        },
        items.length,
      );
      if (!action) return;
      if (action.kind === "saveNext") {
        if (!saveNextRef.current) return;
        e.preventDefault();
        saveNextRef.current();
        return;
      }
      if (action.kind === "sub") {
        e.preventDefault();
        selectIndex(activeIndexRef.current + action.delta, { focusScore: false, scroll: true });
        return;
      }
      if (action.kind === "subIndex") {
        e.preventDefault();
        selectIndex(action.index, { focusScore: false, scroll: true });
        return;
      }
      if (action.kind === "student") {
        const targetId = action.delta < 0 ? prevAttemptId : nextAttemptId;
        if (targetId === null) return;
        e.preventDefault();
        if (unsavedScores.size > 0 && !window.confirm(profText.unsavedScoreConfirm)) return;
        router.push(`/prof/exams/${examId}/attempts/${targetId}`);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [examId, items.length, nextAttemptId, prevAttemptId, router, selectIndex]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      items,
      viewMode,
      setViewMode,
      activeIndex,
      activeSubId: items[activeIndex]?.subquestionId ?? null,
      selectIndex,
      selectBySubId,
      registerScoreFocus,
      registerSaveNext,
    }),
    [items, viewMode, activeIndex, selectIndex, selectBySubId, registerScoreFocus, registerSaveNext],
  );

  return <WorkspaceContext value={value}>{children}</WorkspaceContext>;
}

export function useSheetWorkspace(): WorkspaceContextValue | null {
  return useContext(WorkspaceContext);
}

/** 소문항 보기 전환 줄: [전체 보기 | 한 소문항씩] + 한 소문항씩일 때 이전·다음·소문항 바로가기. 소문항이 2개 이상일 때만 보인다. */
export function SubquestionViewBar() {
  const ws = useSheetWorkspace();
  if (!ws || ws.items.length <= 1) return null;
  const { items, viewMode, setViewMode, activeIndex, selectIndex } = ws;

  return (
    <div className="card flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
      <div className="flex items-center gap-1.5" role="group" aria-label={profText.viewModeLabel}>
        <button
          type="button"
          aria-pressed={viewMode === "all"}
          onClick={() => setViewMode("all")}
          className={`btn btn-sm ${viewMode === "all" ? "btn-primary" : "btn-secondary"}`}
        >
          {profText.viewModeAll}
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "single"}
          onClick={() => setViewMode("single")}
          className={`btn btn-sm ${viewMode === "single" ? "btn-primary" : "btn-secondary"}`}
        >
          {profText.viewModeSingle}
        </button>
      </div>
      {viewMode === "single" ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={activeIndex <= 0}
            onClick={() => selectIndex(activeIndex - 1, { scroll: false })}
            className="btn btn-secondary btn-sm"
          >
            {profText.prevSubquestion}
          </button>
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={profText.subquestionTabsLabel}>
            {items.map((it, idx) => (
              <button
                key={it.subquestionId}
                type="button"
                role="tab"
                aria-selected={idx === activeIndex}
                onClick={() => selectIndex(idx, { scroll: false })}
                className={`rounded px-2 py-1 text-xs font-medium tabular-nums ${
                  idx === activeIndex ? "bg-brand-600 text-white" : "border border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"
                }`}
              >
                {it.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={activeIndex >= items.length - 1}
            onClick={() => selectIndex(activeIndex + 1, { scroll: false })}
            className="btn btn-secondary btn-sm"
          >
            {profText.nextSubquestion}
          </button>
        </div>
      ) : (
        <p className="text-xs text-zinc-600">{profText.viewModeAllHint}</p>
      )}
    </div>
  );
}

/** 소문항 카드 틀: '한 소문항씩'에서는 지금 고른 소문항만 보이고 나머지는 숨긴다. */
export function SubquestionSlot({ subquestionId, children }: { subquestionId: number; children: React.ReactNode }) {
  const ws = useSheetWorkspace();
  const hidden = ws !== null && ws.viewMode === "single" && ws.activeSubId !== subquestionId;
  return <div hidden={hidden}>{children}</div>;
}
