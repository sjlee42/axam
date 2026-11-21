"use client";

import type { ExamStatus } from "@/lib/db-enums";
import { FOREIGN_LANGUAGES, type ForeignLanguage } from "@/lib/languages";
import { examLanguagesEditable } from "@/lib/professor/exam-languages-core";

import { setExamLanguagesAction } from "../../../actions";
import { MessageLine } from "../../../message-line";
import { profText } from "../../../text";
import { SETUP_ANCHORS } from "./setup-anchors";
import { reasonText, useAction } from "../../../use-action";
import { LanguageSwitch } from "./language-switch";

/**
 * 응시 언어 (exams.foreign_languages, exam-languages-core). 한국어는 늘 내놓고 영어·중국어는 켜고 끈다. 켜고 끌 때마다 저장한다.
 * 응시를 열기 전(작성 중·점검 중·준비 완료)에만 바꾼다. 켠 언어가 학생의 언어 고르기와 [응시 열기]의 번역 조건이 된다.
 */
export function ExamLanguages({ examId, status, offered }: { examId: number; status: ExamStatus; offered: ForeignLanguage[] }) {
  const { pending, message, run } = useAction();
  const editable = examLanguagesEditable(status);

  const toggle = (language: ForeignLanguage, on: boolean) => {
    const languages = FOREIGN_LANGUAGES.filter((l) => (l === language ? on : offered.includes(l)));
    run(() => setExamLanguagesAction({ examId, languages }), {
      fail: (r) => reasonText(profText.examLanguagesErrors, r.reason),
    });
  };

  return (
    <section id={SETUP_ANCHORS.languages} className="flex flex-col gap-3 card text-sm">
      <h2>{profText.examLanguagesTitle}</h2>
      <p className="text-zinc-600">{profText.examLanguagesNote}</p>
      <div className="flex flex-col gap-2">
        <p className="font-medium text-zinc-800">{profText.examLanguagesKorean}</p>
        {FOREIGN_LANGUAGES.map((l) => (
          <LanguageSwitch key={l} name={profText.language[l]} on={offered.includes(l)} disabled={!editable || pending} onChange={(on) => toggle(l, on)} />
        ))}
      </div>
      {pending && <p className="text-zinc-500">{profText.examLanguagesSaving}</p>}
      {!editable && <p className="text-zinc-500">{profText.examLanguagesLocked}</p>}
      {offered.length === 0 && <p className="text-zinc-600">{profText.examLanguagesKoreanOnly}</p>}
      <MessageLine message={message} />
    </section>
  );
}
