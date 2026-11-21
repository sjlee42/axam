"use client";

// 학생 화면 여럿이 같이 쓰는 조각: 세션 오류 안내, 맨 위 바, 저장 상태 문구, 제출 버튼.
import Link from "next/link";

import { entryText, t, type Lang } from "../i18n";
import type { SaveState, SessionProblem, SubmitState } from "../use-timed-sheet";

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

/** 학생 화면 맨 위 바. 응시·확인 질문 중에는 남은 시간을 함께 보인다. */
export function StudentBar({ language, left }: { language: Lang | null; left?: number }) {
  const text = t(language);
  return (
    <header className="topbar">
      <div className="topbar-inner max-w-3xl">
        <span className="topbar-title">{text.appName}</span>
        {left !== undefined && (
          <span className={`font-mono text-lg tabular-nums ${left <= 300 ? "text-red-700" : ""}`} aria-live="off">
            {text.remaining} {formatTime(left)}
          </span>
        )}
      </div>
    </header>
  );
}

export function saveStateLabel(text: Text): Record<SaveState, string> {
  return { saved: text.saved, unsaved: text.unsaved, saving: text.saving, failed: text.saveFailed };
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
            <button type="button" autoFocus onClick={onSubmit} className="btn btn-primary">
              {labels.yes}
            </button>
            <button
              type="button"
              onClick={() => setState("idle")}
              className="btn btn-secondary"
            >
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
