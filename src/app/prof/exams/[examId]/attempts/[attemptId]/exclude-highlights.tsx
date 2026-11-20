"use client";

import { useState, useTransition } from "react";

import { excludeHighlightsAction } from "../../../../actions";
import { profText } from "../../../../text";

/** [하이라이트 없이 채점 (측정에서 제외)] (highlights-core). 뺄 수 있는지는 서버가 다시 본다. 되돌릴 수 없다. */
export function ExcludeHighlights({ attemptId }: { attemptId: number }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = () => {
    if (!window.confirm(profText.excludeConfirm)) return;
    setError(null);
    startTransition(async () => {
      const r = await excludeHighlightsAction({ attemptId });
      if (!r.ok) setError(profText.excludeErrors[r.reason] ?? profText.excludeErrors.error);
    });
  };

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div>
        <button type="button" disabled={pending} onClick={run} className="rounded-md border border-zinc-300 bg-white px-4 py-2 hover:bg-zinc-100 disabled:opacity-40">
          {profText.excludeButton}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
