"use client";

import { assignHighlightsAction } from "../../actions";
import { MessageLine } from "../../message-line";
import { profText } from "../../text";
import { reasonText, useAction } from "../../use-action";

/** 하이라이트 켬·끔 나누기 (highlights-core). 나눌 수 있는지는 서버가 다시 본다. */
export function HighlightSplit({ examId }: { examId: number }) {
  const { pending, message, run } = useAction();

  const split = () => {
    if (!window.confirm(profText.splitConfirm)) return;
    run(() => assignHighlightsAction({ examId }), {
      ok: (r) => profText.splitDone(r.on, r.off),
      fail: (r) => reasonText(profText.splitErrors, r.reason),
    });
  };

  return (
    <section className="flex flex-col gap-3 card text-sm">
      <h2>{profText.splitTitle}</h2>
      <p className="text-zinc-600">{profText.splitNote}</p>
      <div>
        <button type="button" disabled={pending} onClick={split} className="btn btn-primary">
          {profText.splitButton}
        </button>
      </div>
      <MessageLine message={message} />
    </section>
  );
}
