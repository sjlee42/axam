"use client";

import { useState, useTransition } from "react";

import { translateExamContentAction } from "../../../actions";
import { profText } from "../../../text";

/** 문항 번역 만들기 (translation-core). 준비 완료에서만 보인다. 빠진 것만 만들고, 다 있으면 버튼을 감춘다. */
export function ContentTranslations({ examId, missing }: { examId: number; missing: { en: number; zh: number } }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const E = profText.translationsErrors;

  const run = () => {
    setMessage(null);
    startTransition(async () => {
      const r = await translateExamContentAction({ examId });
      if (r.ok) setMessage({ ok: true, text: profText.translationsDone(r.added.en, r.added.zh) });
      else if (r.reason === "failed") setMessage({ ok: false, text: E.failed(r.languages.map((l) => profText.language[l]).join("·")) });
      else setMessage({ ok: false, text: E[r.reason] });
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5 text-sm">
      <h2 className="font-semibold">{profText.translationsTitle}</h2>
      <p className="text-zinc-600">{profText.translationsNote}</p>
      <p className={missing.en + missing.zh > 0 ? "text-amber-800" : "text-emerald-700"}>{profText.translationsMissing(missing.en, missing.zh)}</p>
      {missing.en + missing.zh > 0 && (
        <div className="flex items-center gap-3">
          <button type="button" disabled={pending} onClick={run} className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {profText.translationsButton}
          </button>
          {pending && <span className="text-zinc-500">{profText.translationsWorking}</span>}
        </div>
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-emerald-700" : "text-red-700"}>
          {message.text}
        </p>
      )}
    </section>
  );
}
