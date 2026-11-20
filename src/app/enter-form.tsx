"use client";

import { useActionState } from "react";

import { enterAction, type EnterState } from "./exam/actions";
import { entryText } from "./exam/i18n";

export function EnterForm() {
  const [state, formAction, pending] = useActionState<EnterState, FormData>(enterAction, { error: null, studentNo: "", name: "", examCode: "" });

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="studentNo" className="label">
          {entryText.studentNoLabel}
        </label>
        <input id="studentNo" name="studentNo" autoComplete="off" spellCheck={false} required autoFocus maxLength={30} defaultValue={state.studentNo} className="input text-base font-mono" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="name" className="label">
          {entryText.nameLabel}
        </label>
        <input id="name" name="name" autoComplete="off" spellCheck={false} required maxLength={50} defaultValue={state.name} className="input text-base" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="examCode" className="label">
          {entryText.examCodeLabel}
        </label>
        <input id="examCode" name="examCode" autoComplete="off" spellCheck={false} required maxLength={20} defaultValue={state.examCode} className="input text-base font-mono" />
      </div>
      <button type="submit" disabled={pending} className="btn btn-primary mt-2 py-2.5 text-base">
        {entryText.enterButton}
      </button>
      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {entryText.errors[state.error]}
        </p>
      )}
    </form>
  );
}
