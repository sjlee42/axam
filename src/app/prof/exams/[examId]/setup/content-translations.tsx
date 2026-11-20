"use client";

import { useState, useTransition } from "react";

import type { GlossaryRow } from "@/lib/exam-ai/translate";

import { translateExamContentAction } from "../../../actions";
import { profText } from "../../../text";

/**
 * 문항 번역 만들기 (translation-core). 준비 완료에서만 보인다. 빠진 것만 만들고, 번역과 개념어 대응표가 다 있으면 버튼을 감춘다.
 * 개념어 대응표(glossary, 아직 없으면 null)는 읽기만 한다. 고치는 화면은 없다.
 */
export function ContentTranslations({ examId, missing, glossary }: { examId: number; missing: { en: number; zh: number }; glossary: GlossaryRow[] | null }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const E = profText.translationsErrors;
  const todo = missing.en + missing.zh > 0 || glossary === null;

  const run = () => {
    setMessage(null);
    startTransition(async () => {
      const r = await translateExamContentAction({ examId });
      if (r.ok) setMessage({ ok: true, text: profText.translationsDone(r.added.en, r.added.zh, r.glossaryTerms) });
      else if (r.reason === "failed") setMessage({ ok: false, text: E.failed(r.languages.map((l) => profText.language[l]).join("·")) });
      else setMessage({ ok: false, text: E[r.reason] });
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5 text-sm">
      <h2 className="font-semibold">{profText.translationsTitle}</h2>
      <p className="text-zinc-600">{profText.translationsNote}</p>
      <p className={missing.en + missing.zh > 0 ? "text-amber-800" : "text-emerald-700"}>{profText.translationsMissing(missing.en, missing.zh)}</p>
      {todo && (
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
      <Glossary glossary={glossary} />
    </section>
  );
}

function Glossary({ glossary }: { glossary: GlossaryRow[] | null }) {
  const H = profText.glossaryHead;
  if (glossary === null) return <p className="text-zinc-500">{`${profText.glossaryTitle}: ${profText.glossaryNone}`}</p>;
  return (
    <details className="flex flex-col gap-2">
      <summary className="cursor-pointer font-medium">
        {profText.glossaryTitle} · {profText.glossaryCount(glossary.length)}
      </summary>
      <p className="mt-2 text-zinc-600">{profText.glossaryNote}</p>
      {glossary.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-zinc-500">
              <tr>
                {[H.ko, H.variants, H.en, H.source, H.zh, H.page].map((h) => (
                  <th key={h} className="py-1 pr-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {glossary.map((g) => (
                <tr key={g.ko} className="border-t border-zinc-100">
                  <td className="py-1 pr-3">{g.ko}</td>
                  <td className="py-1 pr-3 text-zinc-500">{g.koVariants.join(", ")}</td>
                  <td className="py-1 pr-3">{g.en}</td>
                  <td className={`py-1 pr-3 ${g.enFromMaterial ? "text-zinc-500" : "text-amber-800"}`}>{profText.glossaryFromMaterial(g.enFromMaterial)}</td>
                  <td className="py-1 pr-3">{g.zh}</td>
                  <td className="py-1 pr-3 text-zinc-500">{g.page}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
