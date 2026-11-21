"use client";

import { useActionState } from "react";

import { enterByCodeAction, type CodeEnterState } from "../../../../actions";
import { lmsText } from "../../../../text";

/** 학생의 응시 코드 칸. 학번·이름은 서버가 로그인한 계정에서 꺼낸다. */
export function CodeEnterForm() {
  const [state, formAction, pending] = useActionState<CodeEnterState, FormData>(enterByCodeAction, { error: null, examCode: "" });
  const message = state.error === "not_student" ? lmsText.notStudent : state.error ? lmsText.enterErrors[state.error] : null;

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <label htmlFor="examCode" className="text-sm font-medium">
        {lmsText.codeLabel}
      </label>
      <input
        id="examCode"
        name="examCode"
        autoComplete="off"
        spellCheck={false}
        required
        maxLength={20}
        defaultValue={state.examCode}
        autoFocus
        className="input px-4 py-3 font-mono text-lg tracking-wide"
      />
      {message && (
        <p role="alert" className="text-[0.9375rem] text-red-700">
          {message}
        </p>
      )}
      <button type="submit" disabled={pending} className="cursor-pointer rounded-lg bg-(--lms-accent) py-3 text-base font-semibold text-white hover:brightness-110 disabled:opacity-50">
        {lmsText.codeButton}
      </button>
    </form>
  );
}
