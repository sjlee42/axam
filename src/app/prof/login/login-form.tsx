"use client";

import { useActionState } from "react";

import { loginAction, type LoginState } from "../actions";
import { profText } from "../text";

// 사이버캠퍼스처럼 칸 안에 이름을 쓰고(placeholder), 화면 읽기 프로그램용 이름표는 숨겨 둔다.
const FIELD = "input w-full px-4 py-3.5 text-base";

export function LoginForm() {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, { error: null, email: "" });

  return (
    <form action={formAction} className="flex w-full flex-col gap-3">
      <label htmlFor="email" className="sr-only">
        {profText.email}
      </label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="username"
        placeholder={profText.email}
        defaultValue={state.email}
        required
        autoFocus
        className={FIELD}
      />
      <label htmlFor="password" className="sr-only">
        {profText.password}
      </label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        placeholder={profText.password}
        required
        className={FIELD}
      />
      {state.error && (
        <p role="alert" className="text-[0.9375rem] text-red-700">
          {profText.loginErrors[state.error]}
        </p>
      )}
      <button type="submit" disabled={pending} className="btn btn-primary mt-2 w-full py-3.5 text-base">
        {profText.loginButton}
      </button>
    </form>
  );
}
