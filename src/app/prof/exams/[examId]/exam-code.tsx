"use client";

import { useState } from "react";

import { EXAM_CODE_LIMITS } from "@/lib/exam-code";

import { changeExamCodeAction } from "../../actions";
import { MessageLine } from "../../message-line";
import { profText } from "../../text";
import { reasonText, useAction } from "../../use-action";

/** 시험ID 보기. 작성 중·점검 중이면 바꿀 수 있다 (write/setup.ts changeExamCode, 준비 완료부터는 DB도 막는다). */
export function ExamCode({ examId, examCode, editable }: { examId: number; examCode: string; editable: boolean }) {
  const [value, setValue] = useState(examCode);
  const { pending, message, run } = useAction();

  const submit = () => run(() => changeExamCodeAction({ examId, examCode: value }), { fail: (r) => reasonText(profText.examCodeErrors, r.reason) });

  return (
    <section className="flex flex-col gap-2 card text-sm">
      <h2>
        {profText.examCodeLabel} <span className="font-mono">{examCode}</span>
      </h2>
      <p className="text-zinc-500">{editable ? profText.examCodeHint : profText.examCodeLocked}</p>
      {editable && (
        <div className="flex gap-2">
          <input
            aria-label={profText.examCodeLabel}
            value={value}
            disabled={pending}
            maxLength={EXAM_CODE_LIMITS.max}
            spellCheck={false}
            onChange={(e) => setValue(e.target.value)}
            className="input w-64 font-mono"
          />
          <button
            type="button"
            disabled={pending || value.trim() === examCode}
            onClick={submit}
            className="btn btn-primary"
          >
            {profText.changeExamCode}
          </button>
        </div>
      )}
      <MessageLine message={message} />
    </section>
  );
}
