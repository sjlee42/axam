"use client";

import { useState, useTransition } from "react";

import { EXAM_CODE_LIMITS } from "@/lib/exam-code";

import { changeExamCodeAction } from "../../actions";
import { profText } from "../../text";

/** 시험ID 보기. 작성 중·점검 중이면 바꿀 수 있다 (write.ts changeExamCode, 준비 완료부터는 DB도 막는다). */
export function ExamCode({ examId, examCode, editable }: { examId: number; examCode: string; editable: boolean }) {
  const [value, setValue] = useState(examCode);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const r = await changeExamCodeAction({ examId, examCode: value });
      if (!r.ok) setError(profText.examCodeErrors[r.reason] ?? profText.examCodeErrors.error);
    });
  };

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-5 text-sm">
      <h2 className="text-lg font-semibold">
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
            className="w-64 rounded-md border border-zinc-300 px-3 py-2 font-mono outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
          />
          <button
            type="button"
            disabled={pending || value.trim() === examCode}
            onClick={submit}
            className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-40"
          >
            {profText.changeExamCode}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
