"use client";

import { useActionState } from "react";

import { EXAM_CODE_LIMITS } from "@/lib/exam-code";
import { DEFAULT_DURATION_MINUTES, SETUP_LIMITS } from "@/lib/professor/setup-core";

import { createExamAction, type CreateExamState } from "../../actions";
import { profText } from "../../text";

/** defaultTitle: 제목 칸에 미리 넣는 글 (LMS 과목 화면에서 만들 때 과목 이름). */
export function NewExamForm({ defaultTitle = "" }: { defaultTitle?: string }) {
  const [state, formAction, pending] = useActionState<CreateExamState, FormData>(createExamAction, {
    error: null,
    title: defaultTitle,
    durationMinutes: String(DEFAULT_DURATION_MINUTES),
    examCode: "",
  });
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <label htmlFor="title" className="label mt-2 first:mt-0">
        {profText.examTitleLabel}
      </label>
      <input id="title" name="title" required maxLength={SETUP_LIMITS.title} defaultValue={state.title} autoFocus className="input" />
      <label htmlFor="examCode" className="label mt-2 first:mt-0">
        {profText.examCodeLabel}
      </label>
      <input
        id="examCode"
        name="examCode"
        required
        autoComplete="off"
        spellCheck={false}
        minLength={EXAM_CODE_LIMITS.min}
        maxLength={EXAM_CODE_LIMITS.max}
        pattern="[A-Za-z0-9\-]+"
        defaultValue={state.examCode}
        className="input w-64 font-mono"
      />
      <p className="hint">{profText.examCodeHint}</p>
      <label htmlFor="durationMinutes" className="label mt-2 first:mt-0">
        {profText.durationLabel}
      </label>
      <input
        id="durationMinutes"
        name="durationMinutes"
        type="number"
        required
        min={SETUP_LIMITS.durationMinutes.min}
        max={SETUP_LIMITS.durationMinutes.max}
        step={1}
        defaultValue={state.durationMinutes}
        className="input w-32"
      />
      <p className="hint">{profText.createExamNote}</p>
      <button type="submit" disabled={pending} className="btn btn-primary mt-3 self-start">
        {profText.createExam}
      </button>
      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {profText.createErrors[state.error]}
        </p>
      )}
    </form>
  );
}
