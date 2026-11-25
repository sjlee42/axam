"use client";

import type { ExamStatus } from "@/lib/db-enums";
import { examSequentialEditable } from "@/lib/professor/exam-sequential-core";

import { setExamSequentialAction } from "../../../actions";
import { MessageLine } from "../../../message-line";
import { profText } from "../../../text";
import { reasonText, useAction } from "../../../use-action";
import { LanguageSwitch } from "./language-switch";
import { SETUP_ANCHORS } from "./setup-anchors";

/**
 * 소문항 순서대로 풀기 (exams.sequential_subquestions, exam-sequential-core). 켜고 끌 때마다 저장한다. 기본은 끔.
 * 응시를 열기 전(작성 중·점검 중·준비 완료)에만 바꾼다 (응시 언어와 같다).
 */
export function ExamSequential({ examId, status, on }: { examId: number; status: ExamStatus; on: boolean }) {
  const { pending, message, run } = useAction();
  const editable = examSequentialEditable(status);

  const toggle = (next: boolean) =>
    run(() => setExamSequentialAction({ examId, on: next }), {
      fail: (r) => reasonText(profText.sequentialErrors, r.reason),
    });

  return (
    <section id={SETUP_ANCHORS.sequence} className="flex flex-col gap-3 card text-sm">
      <h2>{profText.sequentialTitle}</h2>
      <p className="text-zinc-600">{profText.sequentialNote}</p>
      <LanguageSwitch name={profText.sequentialSwitch} on={on} disabled={!editable || pending} onChange={toggle} />
      {pending && <p className="text-zinc-500">{profText.sequentialSaving}</p>}
      {!editable && <p className="text-zinc-500">{profText.sequentialLocked}</p>}
      <MessageLine message={message} />
    </section>
  );
}
