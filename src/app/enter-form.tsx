"use client";

import { useActionState } from "react";

import { enterAction, type EnterState } from "./exam/actions";
import { entryText } from "./exam/i18n";

export function EnterForm() {
  const [state, formAction, pending] = useActionState<EnterState, FormData>(enterAction, { error: null });

  return (
    <form action={formAction} className="flex w-full flex-col gap-3">
      <label htmlFor="code" className="text-sm font-medium text-zinc-700">
        {entryText.codeLabel}
      </label>
      <input
        id="code"
        name="code"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
        autoFocus
        className="rounded-md border border-zinc-300 px-3 py-2 font-mono text-lg tracking-widest uppercase outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
      />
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
