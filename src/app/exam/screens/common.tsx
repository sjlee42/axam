"use client";

// 학생 화면 여럿이 같이 쓰는 조각: 세션 오류 안내, 맨 위 바, 저장 상태 문구, 제출 버튼.
import Link from "next/link";
import { useState } from "react";

import { entryText, t, type Lang } from "../i18n";
import type { Field, SaveState, SessionProblem, SubmitState } from "../use-timed-sheet";

export type Text = ReturnType<typeof t>;

export function SessionBanner({ problem }: { problem: SessionProblem }) {
  return (
    <div role="alert" className="notice notice-error flex flex-col gap-2">
      <p>{entryText.session[problem]}</p>
      <Link href="/" className="underline">
        {entryText.backToEntry}
      </Link>
    </div>
  );
}

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** 맨 위 바의 저장 상태: 칸 여럿을 하나로 모은다. 한 칸이라도 실패면 실패, 저장 전·저장 중인 칸이 있으면 저장 중. */
export type BarSave = { kind: "saved" | "saving" | "failed"; at: Date | null };
export function barSave(fields: Field[], at: Date | null): BarSave {
  if (fields.some((f) => f.state === "failed")) return { kind: "failed", at };
  // 이미 낸 소문항이라 받지 않은 칸(closed)은 다시 시도하지 않으므로 저장 중으로 세지 않는다
  if (fields.some((f) => f.state === "unsaved" || f.state === "saving")) return { kind: "saving", at };
  return { kind: "saved", at };
}

const clock = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** 남은 시간 글씨: 10분 이하 amber(warnTen일 때만), redAt초(기본 5분) 이하는 빨간 테두리 상자 (색만으로 알리지 않는다). */
function timeClass(left: number, warnTen: boolean, redAt: number): string {
  if (left <= redAt) return "rounded-md border border-red-200 bg-red-50 px-2 font-semibold text-red-700";
  if (warnTen && left <= 600) return "text-amber-700";
  return "";
}

/**
 * 학생 화면 맨 위 바. 응시·확인 질문 중에는 오른쪽에 '3 / 4 · 저장 상태 · 남은 시간'을 보인다 (있는 것만).
 * 바를 하나로 두는 까닭: 바가 둘이면 높이가 scroll-margin(5rem)을 넘어 소문항 제목을 가린다.
 * 시계는 aria-live를 끈다 (1초마다 읽히지 않게). 5분 알림은 본문의 FiveMinuteNotice가 한 번 읽힌다.
 */
export function StudentBar(props: {
  language: Lang | null;
  left?: number;
  /** 순서대로 풀기의 지금 위치. 좁은 화면(sm 미만)에서는 숨긴다. */
  progress?: { current: number; total: number } | null;
  save?: BarSave;
  /** 순서대로 풀기에서 아직 안 연 소문항 수. 10분 이하일 때만 시간 옆에 붙인다. */
  unopened?: number;
  timeUp?: boolean;
  /** 10분 이하 amber를 쓸지. 확인 질문은 회차가 5분이라 쓰지 않는다 (시작부터 경고색이 된다). */
  warnTen?: boolean;
  /** 빨간 상자로 바꾸는 남은 초. 응시는 5분(300), 확인 질문 회차는 1분(60): 회차가 처음부터 5분이다. */
  redAt?: number;
  /** 시계 앞 이름표. 없으면 '남은 시간'. 확인 질문은 '이 질문 남은 시간'. */
  timeLabel?: string;
}) {
  const { language, left, progress, save, unopened = 0, timeUp = false, warnTen = true, redAt = 300, timeLabel } = props;
  const text = t(language);
  return (
    <header className="topbar">
      <div className="topbar-inner max-w-3xl">
        <span className="topbar-title">{text.appName}</span>
        {left !== undefined && (
          <div className="flex items-center gap-2 text-sm tabular-nums">
            {progress && <span className="hidden text-zinc-600 sm:inline">{`${progress.current} / ${progress.total}`}</span>}
            {progress && save && <span className="hidden text-zinc-600 sm:inline" aria-hidden>·</span>}
            {save && (
              <span className={save.kind === "failed" ? "font-medium text-red-700" : "text-zinc-600"}>
                {save.kind === "failed" ? text.barSaveFailed : save.kind === "saving" ? text.saving : save.at ? text.barSaved(clock(save.at)) : text.saved}
              </span>
            )}
            {save && (
              <span className="text-zinc-600" aria-hidden>
                ·
              </span>
            )}
            {timeUp ? (
              <span className="font-medium text-red-700">{text.timeUpSubmitting}</span>
            ) : (
              <span className="flex items-center gap-2">
                <span className={`flex items-baseline gap-1.5 ${timeClass(left, warnTen, redAt)}`} aria-live="off">
                  <span className="text-sm">{timeLabel ?? text.remaining}</span>
                  <span className="font-mono text-lg tabular-nums">{formatTime(left)}</span>
                </span>
                {unopened > 0 && left <= 600 && <span className="text-amber-700">· {text.unopenedLeft(unopened)}</span>}
              </span>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

/** 남은 시간이 5분이 되는 순간 한 번 띄우는 알림. 처음부터 5분 이하로 열린 화면에서는 띄우지 않는다. */
export function FiveMinuteNotice({ left, text }: { left: number; text: Text }) {
  const [prev, setPrev] = useState(left);
  const [shown, setShown] = useState(false);
  if (left !== prev) {
    setPrev(left);
    if (prev > 300 && left <= 300 && left > 0) setShown(true);
  }
  if (!shown || left <= 0) return null;
  return (
    <p role="status" className="notice notice-warn">
      {text.fiveMinutesLeft}
    </p>
  );
}

export function saveStateLabel(text: Text): Record<SaveState, string> {
  return { saved: text.saved, unsaved: text.unsaved, saving: text.saving, failed: text.saveFailed, closed: text.subquestionClosedSave };
}

/** 제출 버튼 (확인 한 번 더). 응시 화면과 확인 질문 화면이 문구만 바꿔 쓴다. */
export function SubmitFooter(props: {
  state: SubmitState;
  setState: (s: SubmitState) => void;
  onSubmit: () => void;
  labels: { button: string; confirm: string; yes: string; no: string };
  text: Text;
}) {
  const { state, setState, onSubmit, labels, text } = props;
  return (
    <div className="flex flex-col gap-3 border-t border-zinc-200 pt-6">
      {state === "confirm" ? (
        <>
          <p className="font-medium">{labels.confirm}</p>
          <div className="flex gap-3">
            {/* 커서는 [계속 쓰기]에 둔다: 더블클릭·Enter 한 번으로 제출되지 않게 */}
            <button type="button" onClick={onSubmit} className="btn btn-primary">
              {labels.yes}
            </button>
            <button type="button" autoFocus onClick={() => setState("idle")} className="btn btn-secondary">
              {labels.no}
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          disabled={state === "submitting"}
          onClick={() => setState("confirm")}
          className="btn btn-primary self-start"
        >
          {state === "submitting" ? text.submitting : labels.button}
        </button>
      )}
      {state === "failed" && (
        <p role="alert" className="text-sm text-red-700">
          {text.submitFailed}
        </p>
      )}
      {state === "saveFailed" && (
        <p role="alert" className="text-sm text-red-700">
          {text.submitSaveFailed}
        </p>
      )}
    </div>
  );
}
