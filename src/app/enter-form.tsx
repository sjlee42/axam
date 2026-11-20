"use client";

import { useActionState } from "react";

import { enterAction, type EnterState } from "./exam/actions";
import { entryText } from "./exam/i18n";

const input = "rounded-md border border-zinc-300 px-3 py-2 text-lg outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10";

export function EnterForm() {
  const [state, formAction, pending] = useActionState<EnterState, FormData>(enterAction, { error: null, studentNo: "", name: "", examCode: "" });

  return (
    <form action={formAction} className="flex w-full flex-col gap-3">
      <label htmlFor="studentNo" className="text-sm font-medium text-zinc-700">
        {entryText.studentNoLabel}
      </label>
      <input id="studentNo" name="studentNo" autoComplete="off" spellCheck={false} required autoFocus maxLength={30} defaultValue={state.studentNo} className={`${input} font-mono`} />
      <label htmlFor="name" className="text-sm font-medium text-zinc-700">
        {entryText.nameLabel}
      </label>
      <input id="name" name="name" autoComplete="off" spellCheck={false} required maxLength={50} defaultValue={state.name} className={input} />
      <label htmlFor="examCode" className="text-sm font-medium text-zinc-700">
        {entryText.examCodeLabel}
      </label>
      <input id="examCode" name="examCode" autoComplete="off" spellCheck={false} required maxLength={20} defaultValue={state.examCode} className={`${input} font-mono`} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-50"
      >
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
