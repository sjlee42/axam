"use client";

// 입장 뒤 시작 전 화면: 응시 언어 고르기, 안내 확인 → 시작.
import { useState, useTransition } from "react";

import { chooseLanguageAction, startExamAction } from "../actions";
import { dict, t, type Lang } from "../i18n";
import { isSessionProblem, type SessionProblem } from "../use-timed-sheet";
import { SessionBanner } from "./common";

// 버튼 칸 수 (Tailwind가 찾을 수 있게 글자 그대로). 한국어는 늘 있어 1~3개다.
const GRID_COLS: Record<number, string> = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3" };

/** languages: 한국어 + 시험이 내놓는 외국어 (서버의 StudentExamView.languages). 서버가 고른 언어를 다시 확인한다. */
export function LanguageChooser({ languages }: { languages: Lang[] }) {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<SessionProblem | null>(null);

  function choose(lang: Lang) {
    start(async () => {
      const r = await chooseLanguageAction(lang);
      if (isSessionProblem(r)) setProblem(r.reason);
    });
  }

  return (
    <div className="page max-w-xl py-12">
      {languages.map((lang) => (
        <div key={lang} className="card text-sm text-zinc-700">
          <p className="font-semibold text-zinc-900">{dict[lang].chooseLanguageTitle}</p>
          <p>
            {dict[lang].chooseLanguageBody} {dict[lang].chooseLanguageFixed}
          </p>
        </div>
      ))}
      <div className={`grid gap-3 ${GRID_COLS[languages.length] ?? "grid-cols-3"}`}>
        {languages.map((lang) => (
          <button
            key={lang}
            type="button"
            disabled={pending}
            onClick={() => choose(lang)}
            className="btn btn-secondary py-3 text-lg"
          >
            {dict[lang].languageNames[lang]}
          </button>
        ))}
      </div>
      {problem && <SessionBanner problem={problem} />}
    </div>
  );
}

export function StartButton({ language }: { language: Lang }) {
  const text = t(language);
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<SessionProblem | null>(null);

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await startExamAction();
            if (isSessionProblem(r)) setProblem(r.reason);
          })
        }
        className="btn btn-primary self-start px-5 py-2.5 text-base"
      >
        {pending ? text.working : text.startButton}
      </button>
      {problem && <SessionBanner problem={problem} />}
    </div>
  );
}
