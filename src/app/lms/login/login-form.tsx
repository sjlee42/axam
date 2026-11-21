"use client";

import { useActionState } from "react";

import { lmsLoginAction, type LmsLoginState } from "../actions";
import { lmsText } from "../text";

const FIELD = "input w-full px-4 py-3.5 text-base";

export function LmsLoginForm() {
  const [state, formAction, pending] = useActionState<LmsLoginState, FormData>(lmsLoginAction, { error: null, email: "" });

  return (
    <form action={formAction} className="flex w-full flex-col gap-3">
      <label htmlFor="email" className="sr-only">
        {lmsText.emailLabel}
      </label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="username"
        spellCheck={false}
        placeholder={lmsText.emailPlaceholder}
        defaultValue={state.email}
        required
        autoFocus
        className={FIELD}
      />
      <label htmlFor="password" className="sr-only">
        {lmsText.passwordLabel}
      </label>
      <input id="password" name="password" type="password" autoComplete="current-password" placeholder={lmsText.passwordPlaceholder} required className={FIELD} />
      {state.error && (
        <p role="alert" className="text-[0.9375rem] text-red-700">
          {lmsText.loginErrors[state.error]}
        </p>
      )}
      <button type="submit" disabled={pending} className="mt-2 w-full cursor-pointer rounded-lg bg-(--lms-accent) py-3.5 text-base font-semibold text-white hover:brightness-110 disabled:opacity-50">
        {lmsText.loginButton}
      </button>
    </form>
  );
}
