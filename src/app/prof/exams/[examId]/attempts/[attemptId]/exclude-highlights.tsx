"use client";

import { excludeHighlightsAction } from "../../../../actions";
import { MessageLine } from "../../../../message-line";
import { profText } from "../../../../text";
import { reasonText, useAction } from "../../../../use-action";

/** [하이라이트 없이 채점 (측정에서 제외)] (highlights-core). 뺄 수 있는지는 서버가 다시 본다. 되돌릴 수 없다. */
export function ExcludeHighlights({ attemptId }: { attemptId: number }) {
  const { pending, message, run } = useAction();

  const exclude = () => {
    if (!window.confirm(profText.excludeConfirm)) return;
    run(() => excludeHighlightsAction({ attemptId }), { fail: (r) => reasonText(profText.excludeErrors, r.reason) });
  };

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div>
        <button type="button" disabled={pending} onClick={exclude} className="btn btn-secondary">
          {profText.excludeButton}
        </button>
      </div>
      <MessageLine message={message} />
    </div>
  );
}
