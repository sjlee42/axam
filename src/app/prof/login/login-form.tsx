"use client";

import { useActionState } from "react";

import { loginAction, type LoginState } from "../actions";
import { profText } from "../text";

export function LoginForm() {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, { error: null, email: "" });
  const input =
    "rounded-md border border-zinc-300 px-3 py-2 outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10";

  return (
    <form action={formAction} className="flex w-full flex-col gap-3">
      <label htmlFor="email" className="text-sm font-medium text-zinc-700">
        {profText.email}
      </label>
      <input id="email" name="email" type="email" autoComplete="username" defaultValue={state.email} required autoFocus className={input} />
      <label htmlFor="password" className="text-sm font-medium text-zinc-700">
        {profText.password}
      </label>
      <input id="password" name="password" type="password" autoComplete="current-password" required className={input} />
      <button
        type="submit"
        disabled={pending}
        className="mt-2 rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-50"
      >
        {profText.loginButton}
      </button>
      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {profText.loginErrors[state.error]}
        </p>
      )}
    </form>
  );
}
