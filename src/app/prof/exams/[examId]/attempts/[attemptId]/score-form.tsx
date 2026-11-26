"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef } from "react";

import { startGradingAction } from "../../../../actions";
import { profText } from "../../../../text";

/** 지금 열린 채점 기록 번호. 여는 중이면 그 Promise (저장이 기다렸다가 번호를 넘긴다: 마지막 점수가 기록을 끝내야 한다). */
const SessionContext = createContext<{ current: Promise<number | null> | null }>({ current: null });

/**
 * 채점 시간: 답안지가 보이면 기록을 하나 연다. 그 응시의 소문항에 점수가 다 들어가면 서버가 끝을 적는다.
 * 화면 그리기(미리 가져오기 포함)에서 쓰지 않으려고 브라우저에서 보인 뒤에 부른다.
 * cacheComponents는 지나온 화면을 숨겨 두었다가 되살린다(Activity). 숨겨질 때 effect가 정리되므로 기록 번호를 비우고,
 * 다시 보이면 새 기록을 연다 (다른 학생을 채점한 시간이 섞이지 않게). 잠깐 기다렸다 여는 것은 개발 모드의 효과 두 번 실행에 기록이 둘 생기지 않게.
 */
export function GradingSession({ attemptId, enabled, children }: { attemptId: number; enabled: boolean; children: React.ReactNode }) {
  const session = useRef<Promise<number | null> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let release: (id: number | null) => void = () => {};
    session.current = new Promise((resolve) => (release = resolve));
    const timer = setTimeout(() => {
      startGradingAction({ attemptId })
        .then((r) => release(r.workSessionId))
        .catch(() => release(null)); // 기록을 못 열어도 채점은 된다 (점수 저장은 기록 번호 없이도 된다)
    }, 300);
    return () => {
      clearTimeout(timer);
      release(null); // 숨겨진 화면의 기록 번호는 쓰지 않는다
      session.current = null;
    };
  }, [attemptId, enabled]);
  return <SessionContext value={session}>{children}</SessionContext>;
}

/** 지금 열린 채점 기록을 기다린다 (점수를 넣으면 그 줄의 채점 시간을 끝낸다). */
export function useGradingSession(): () => Promise<number | null> {
  const session = useContext(SessionContext);
  return () => session.current ?? Promise.resolve(null);
}

/**
 * 저장하지 않은 점수 입력이 있는 답안 칸 (답안지 사이 이동 전에 묻는다). 이 화면의 점수 칸(grading-panel.tsx)이 채우고,
 * 숨겨지거나 사라질 때 비운다 (Activity로 숨은 답안지의 칸은 세지 않는다).
 */
export const unsavedScores = new Set<number>();

/**
 * 답안지 사이 이동: '← 이전 학생 · 3 / 10 · 미채점 4명 · 다음 학생 →' (가명 순). 처음·끝에서는 잠근다. 저장하지 않은 점수가 있으면 먼저 묻는다.
 * unscoredLeft: 미채점 수 (이 학생 포함). 채점 중이 아니면 null (세지 않는다).
 */
export function SheetNav({
  examId,
  prev,
  next,
  index,
  total,
  unscoredLeft,
}: {
  examId: number;
  prev: number | null;
  next: number | null;
  index: number;
  total: number;
  unscoredLeft: number | null;
}) {
  const router = useRouter();
  const go = (id: number | null) => {
    if (id === null) return;
    if (unsavedScores.size > 0 && !window.confirm(profText.unsavedScoreConfirm)) return;
    router.push(`/prof/exams/${examId}/attempts/${id}`);
  };
  return (
    <div className="flex items-center gap-2 text-sm">
      <button type="button" className="btn btn-secondary btn-sm" disabled={prev === null} onClick={() => go(prev)}>
        {profText.prevStudent}
      </button>
      <span className="text-zinc-600 tabular-nums">{profText.studentPosition(index, total, unscoredLeft)}</span>
      <button type="button" className="btn btn-secondary btn-sm" disabled={next === null} onClick={() => go(next)}>
        {profText.nextStudent}
      </button>
    </div>
  );
}
