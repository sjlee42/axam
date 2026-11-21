"use client";

import { useState } from "react";

import type { GlossaryRow } from "@/lib/exam-ai/translate-glossary";
import type { ForeignLanguage } from "@/lib/languages";

import { translateExamContentAction } from "../../../actions";
import { MessageLine } from "../../../message-line";
import { profText } from "../../../text";
import { useAction } from "../../../use-action";
import { LanguageSwitch } from "./language-switch";
import { canTranslate, chosenLanguages, effectiveToggles, type LanguageToggles } from "./translation-toggles";
import { SETUP_ANCHORS } from "./setup-anchors";

/**
 * 문항 번역 만들기 (translation-core). 준비 완료이고 응시 외국어를 하나 이상 켰을 때만 보인다. 빠진 것만 만들고, 번역과 개념어 대응표가 다 있으면 버튼을 감춘다.
 * offered: 시험이 내놓는 응시 외국어 (응시 언어 칸, exams.foreign_languages). 그 언어만 세고 고를 수 있다.
 * 개념어 대응표(glossary, 아직 없으면 null)는 읽기만 한다. 고치는 화면은 없다.
 */
export function ContentTranslations({
  examId,
  offered,
  missing,
  glossary,
}: {
  examId: number;
  offered: ForeignLanguage[];
  missing: Record<ForeignLanguage, number>;
  glossary: GlossaryRow[] | null;
}) {
  const { pending, message, run } = useAction();
  // 교수가 바꾼 토글만 기억한다. 안 바꾼 토글은 빠진 개수를 따라간다 (번역 뒤 다 옮긴 언어는 꺼진다).
  const [overrides, setOverrides] = useState<Partial<LanguageToggles>>({});
  const toggles = effectiveToggles(missing, offered, overrides);
  const chosen = chosenLanguages(toggles);
  const E = profText.translationsErrors;
  const missingTotal = offered.reduce((n, l) => n + missing[l], 0);
  const todo = missingTotal > 0 || glossary === null;

  const translate = () =>
    run(() => translateExamContentAction({ examId, languages: chosen }), {
      ok: (r) => profText.translationsDone(chosen.map((l) => ({ name: profText.language[l], count: r.added[l] })), r.glossaryTerms),
      fail: (r) => (r.reason === "failed" ? E.failed(r.languages.map((l) => profText.language[l]).join("·")) : E[r.reason]),
    });

  return (
    <section id={SETUP_ANCHORS.translations} className="flex flex-col gap-3 card text-sm">
      <h2>{profText.translationsTitle}</h2>
      <p className="text-zinc-600">{profText.translationsNote}</p>
      <p className={missingTotal > 0 ? "text-amber-800" : "text-emerald-700"}>
        {profText.translationsMissing(offered.map((l) => ({ name: profText.language[l], count: missing[l] })))}
      </p>
      {todo && (
        <div className="flex flex-col gap-3">
          <fieldset className="flex flex-col gap-2" disabled={pending}>
            <legend className="label mb-1">{profText.translationsChooseLabel}</legend>
            {offered.map((l) => (
              <LanguageSwitch
                key={l}
                name={profText.language[l]}
                state={profText.translationsLanguageState(missing[l])}
                on={toggles[l]}
                onChange={(on) => setOverrides((prev) => ({ ...prev, [l]: on }))}
              />
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={!canTranslate(toggles, pending)} onClick={translate} className="btn btn-primary">
              {profText.translationsButton}
            </button>
            {pending && <span className="text-zinc-500">{profText.translationsWorking}</span>}
            {!pending && chosen.length === 0 && <span className="text-zinc-500">{profText.translationsNoneChosen}</span>}
          </div>
        </div>
      )}
      <MessageLine message={message} />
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
