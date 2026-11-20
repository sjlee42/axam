"use client";

import { useActionState } from "react";

import { loginAction, type LoginState } from "../actions";
import { profText } from "../text";

export function LoginForm() {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, { error: null, email: "" });

  return (
    <form action={formAction} className="flex w-full flex-col gap-2">
      <label htmlFor="email" className="label mt-2 first:mt-0">
        {profText.email}
      </label>
      <input id="email" name="email" type="email" autoComplete="username" defaultValue={state.email} required autoFocus className="input" />
      <label htmlFor="password" className="label mt-2 first:mt-0">
        {profText.password}
      </label>
      <input id="password" name="password" type="password" autoComplete="current-password" required className="input" />
      <button
        type="submit"
        disabled={pending}
        className="btn btn-primary mt-4"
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
