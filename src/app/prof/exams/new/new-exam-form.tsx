"use client";

import { useActionState } from "react";

import { EXAM_CODE_LIMITS } from "@/lib/exam-code";
import { DEFAULT_DURATION_MINUTES, SETUP_LIMITS } from "@/lib/professor/setup-core";

import { createExamAction, type CreateExamState } from "../../actions";
import { profText } from "../../text";

const input = "rounded-md border border-zinc-300 bg-white px-3 py-2 outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10";

export function NewExamForm() {
  const [state, formAction, pending] = useActionState<CreateExamState, FormData>(createExamAction, {
    error: null,
    title: "",
    durationMinutes: String(DEFAULT_DURATION_MINUTES),
    examCode: "",
  });
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <label htmlFor="title" className="text-sm font-medium text-zinc-700">
        {profText.examTitleLabel}
      </label>
      <input id="title" name="title" required maxLength={SETUP_LIMITS.title} defaultValue={state.title} autoFocus className={input} />
      <label htmlFor="examCode" className="text-sm font-medium text-zinc-700">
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
        className={`${input} w-64 font-mono`}
      />
      <p className="text-sm text-zinc-500">{profText.examCodeHint}</p>
      <label htmlFor="durationMinutes" className="text-sm font-medium text-zinc-700">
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
        className={`${input} w-32`}
      />
      <p className="text-sm text-zinc-500">{profText.createExamNote}</p>
      <button type="submit" disabled={pending} className="mt-2 self-start rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-50">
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
