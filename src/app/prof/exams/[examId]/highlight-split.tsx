"use client";

import { useState, useTransition } from "react";

import { assignHighlightsAction } from "../../actions";
import { profText } from "../../text";

/** 하이라이트 켬·끔 나누기 (highlights-core). 나눌 수 있는지는 서버가 다시 본다. */
export function HighlightSplit({ examId }: { examId: number }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const run = () => {
    if (!window.confirm(profText.splitConfirm)) return;
    setMessage(null);
    startTransition(async () => {
      const r = await assignHighlightsAction({ examId });
      setMessage(r.ok ? { ok: true, text: profText.splitDone(r.on, r.off) } : { ok: false, text: profText.splitErrors[r.reason] ?? profText.splitErrors.error });
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5 text-sm">
      <h2 className="font-semibold">{profText.splitTitle}</h2>
      <p className="text-zinc-600">{profText.splitNote}</p>
      <div>
        <button type="button" disabled={pending} onClick={run} className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
          {profText.splitButton}
        </button>
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-emerald-700" : "text-red-700"}>
          {message.text}
        </p>
      )}
    </section>
  );
}
