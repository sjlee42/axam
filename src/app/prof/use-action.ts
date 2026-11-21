import { useState, useTransition } from "react";

/** 버튼 아래에 보이는 한 줄: 됐으면 ok(초록), 안 됐으면 알림(빨강). */
export type ActionMessage = { ok: boolean; text: string };

type Result = { ok: boolean };
type Handlers<R extends Result> = {
  /** 성공했을 때. 글을 돌려주면 초록으로 보이고, ActionMessage를 돌려주면 그대로 보인다. 아무것도 안 돌려주면 비운 채로 둔다. */
  ok?: (r: Extract<R, { ok: true }>) => string | ActionMessage | void;
  /** 실패했을 때 보일 글. */
  fail: (r: Extract<R, { ok: false }>) => string;
};

/** 실패 이유 → 글. 없는 이유면 error 글. */
export const reasonText = (texts: Record<string, string>, reason: string): string => texts[reason] ?? texts.error;

/**
 * 교수 화면 버튼 하나(또는 몇 개)가 서버 액션을 부르는 흐름: 앞 글을 비우고, transition 안에서 부르고, 결과를 글 한 줄로 바꾼다.
 * 확인 창(window.confirm)과 입력 검사는 부르는 쪽이 run 전에 한다. 검사에 걸린 글은 setMessage로 직접 넣는다.
 */
export function useAction() {
  const [message, setMessage] = useState<ActionMessage | null>(null);
  const [pending, startTransition] = useTransition();

  const run = <R extends Result>(call: () => Promise<R>, on: Handlers<R>) => {
    setMessage(null);
    startTransition(async () => {
      const r = await call();
      if (!r.ok) {
        setMessage({ ok: false, text: on.fail(r as Extract<R, { ok: false }>) });
        return;
      }
      const shown = on.ok?.(r as Extract<R, { ok: true }>);
      if (shown !== undefined) setMessage(typeof shown === "string" ? { ok: true, text: shown } : shown);
    });
  };

  /** 실패 글만 보이는 화면용. */
  const error = message && !message.ok ? message.text : null;
  return { pending, message, error, setMessage, run };
}
