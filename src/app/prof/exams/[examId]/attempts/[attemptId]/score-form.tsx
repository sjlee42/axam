"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";

import type { SheetScore } from "@/lib/professor/sheet-core";

import { saveScoreAction, startGradingAction, type ScoreActionResult } from "../../../../actions";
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

/** 저장하지 않은 점수 입력이 있는 답안 칸 (답안지 사이 이동 전에 묻는다). 이 화면의 ScoreForm들이 채운다. */
const unsaved = new Set<number>();

/** 답안지 사이 이동: '← 이전 학생 · 3 / 10 · 다음 학생 →' (가명 순). 처음·끝에서는 잠근다. 저장하지 않은 점수가 있으면 먼저 묻는다. */
export function SheetNav({ examId, prev, next, index, total }: { examId: number; prev: number | null; next: number | null; index: number; total: number }) {
  const router = useRouter();
  const go = (id: number | null) => {
    if (id === null) return;
    if (unsaved.size > 0 && !window.confirm(profText.unsavedScoreConfirm)) return;
    router.push(`/prof/exams/${examId}/attempts/${id}`);
  };
  return (
    <div className="flex items-center gap-2 text-sm">
      <button type="button" className="btn btn-secondary btn-sm" disabled={prev === null} onClick={() => go(prev)}>
        {profText.prevStudent}
      </button>
      <span className="text-zinc-600 tabular-nums">{profText.studentPosition(index, total)}</span>
      <button type="button" className="btn btn-secondary btn-sm" disabled={next === null} onClick={() => go(next)}>
        {profText.nextStudent}
      </button>
    </div>
  );
}

const time = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function ScoreForm({
  answerId,
  maxPoints,
  current,
  history,
  disabled,
}: {
  answerId: number;
  maxPoints: number;
  current: SheetScore | null;
  history: SheetScore[];
  disabled: boolean;
}) {
  const session = useContext(SessionContext);
  const [points, setPoints] = useState(current ? String(current.points) : "");
  const [memo, setMemo] = useState(current?.memo ?? "");
  const [result, setResult] = useState<ScoreActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  // 저장된 값과 다른 입력은 "저장 안 됨"으로 보인다 (화면을 떠났다 와도 입력이 남아 있어 저장된 것처럼 보이지 않게)
  const dirty = points !== (current ? String(current.points) : "") || memo !== (current?.memo ?? "");
  useEffect(() => {
    if (dirty) unsaved.add(answerId);
    else unsaved.delete(answerId);
    return () => {
      unsaved.delete(answerId);
    };
  }, [dirty, answerId]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = points.trim() === "" ? Number.NaN : Number(points);
    startTransition(async () => {
      const workSessionId = session.current ? await session.current : null;
      setResult(await saveScoreAction({ answerId, points: value, memo, ...(workSessionId ? { workSessionId } : {}) }));
    });
  };

  // 점수를 넣을 수 없는 때(채점 중·응시 완료가 아님)에는 입력 칸을 그리지 않는다. 이미 넣은 점수와 이력만 읽기로 보인다.
  if (disabled && !current && history.length === 0) return null;

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 border-t border-zinc-200 pt-4 text-sm">
      {!disabled && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="label">{profText.scoreLabel(maxPoints)}</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={maxPoints}
              step={0.1}
              value={points}
              onChange={(e) => {
                setPoints(e.target.value);
                setResult(null);
              }}
              disabled={disabled}
              required
              className="input w-28"
            />
          </label>
          <label className="flex min-w-48 flex-1 flex-col gap-1">
            <span className="label">{profText.memoLabel}</span>
            <input
              value={memo}
              onChange={(e) => {
                setMemo(e.target.value);
                setResult(null);
              }}
              maxLength={2000}
              disabled={disabled}
              className="input"
            />
          </label>
          <button
            type="submit"
            disabled={disabled || pending || (current !== null && !dirty)}
            className="btn btn-primary"
          >
            {profText.saveScore}
          </button>
          {result?.ok && !dirty && <span className="text-emerald-700">{profText.saved}</span>}
          {dirty && (current !== null || points !== "") && <span className="text-amber-700">{profText.unsaved}</span>}
        </div>
      )}
      {!disabled && result && !result.ok && (
        <p role="alert" className="text-red-700">
          {profText.scoreErrors[result.reason]}
        </p>
      )}
      {current && (
        <p className="text-zinc-600">
          {profText.currentScore(current.points)} · {time.format(new Date(current.createdAt))}
          {current.memo && ` · ${current.memo}`}
        </p>
      )}
      {history.length > 0 && (
        <details className="text-zinc-600">
          <summary className="cursor-pointer">
            {profText.scoreHistory} ({history.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {[...history].reverse().map((h) => (
              <li key={h.id}>
                {profText.points(h.points)} · {time.format(new Date(h.createdAt))}
                {h.memo && ` · ${h.memo}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </form>
  );
}
