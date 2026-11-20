"use client";

import { useState, useTransition } from "react";

import { actionsFor, type Blocker, type ExamAction } from "@/lib/professor/status-core";
import type { Database } from "@/lib/supabase/database.types";

import { changeExamStatusAction } from "../../../actions";
import { profText } from "../../../text";

type ExamStatus = Database["public"]["Enums"]["exam_status"];

type Outcome = { kind: "error"; message: string } | { kind: "blockers"; blockers: Blocker[] } | { kind: "closed"; done: number; failed: number } | null;

/**
 * 상태 버튼 (status-core). 되돌릴 수 없는 버튼은 한 번 더 묻는다. 넘어가기 전에 갖출 것은 서버가 센 목록을 그대로 보여 준다.
 * 저장하지 않은 고침이 있으면 [선택 완료]를 막는다 (서버는 저장된 내용으로 판단한다).
 */
export function StatusPanel({
  examId,
  status,
  unfinishedAttempts,
  dirty,
  setupSessionId,
}: {
  examId: number;
  status: ExamStatus;
  unfinishedAttempts: number;
  dirty: boolean;
  setupSessionId: () => number | null;
}) {
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [pending, startTransition] = useTransition();
  const actions = actionsFor(status, unfinishedAttempts);
  if (actions.length === 0) return null;

  const run = (action: ExamAction) => {
    const text = profText.actions[action];
    const closeAgain = action === "close" && status === "grading";
    if (text.confirm && !closeAgain && !window.confirm(text.confirm)) return;
    setOutcome(null);
    startTransition(async () => {
      const sessionId = action === "select_done" ? setupSessionId() : null;
      const r = await changeExamStatusAction({ examId, action, ...(sessionId ? { setupSessionId: sessionId } : {}) });
      if (r.ok) {
        if (r.finished) setOutcome({ kind: "closed", ...r.finished });
        return;
      }
      if (r.reason === "not_ready") setOutcome({ kind: "blockers", blockers: r.blockers });
      else setOutcome({ kind: "error", message: profText.statusErrors[r.reason] });
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5">
      <h2 className="font-semibold">{profText.statusTitle}</h2>
      <div className="flex flex-wrap gap-3">
        {actions.map((action) => {
          const blockedByDirty = action === "select_done" && dirty;
          const closeAgain = action === "close" && status === "grading";
          return (
            <div key={action} className="flex max-w-xs flex-col gap-1">
              <button
                type="button"
                disabled={pending || blockedByDirty}
                onClick={() => run(action)}
                className={`rounded-md px-4 py-2 text-sm font-medium disabled:opacity-40 ${
                  action === "reopen" ? "border border-zinc-300 bg-white hover:bg-zinc-100" : "bg-zinc-900 text-white hover:bg-zinc-700"
                }`}
              >
                {profText.actions[action].label}
              </button>
              <p className="text-xs text-zinc-500">
                {blockedByDirty ? profText.saveFirst : closeAgain ? profText.closeAgain(unfinishedAttempts) : profText.actions[action].note}
              </p>
            </div>
          );
        })}
      </div>
      <Result outcome={outcome} />
    </section>
  );
}

function Result({ outcome }: { outcome: Outcome }) {
  if (!outcome) return null;
  if (outcome.kind === "error") return <p role="alert" className="text-sm text-red-700">{outcome.message}</p>;
  if (outcome.kind === "closed") {
    return (
      <p role="status" className={`text-sm ${outcome.failed > 0 ? "text-red-700" : "text-emerald-700"}`}>
        {profText.closeResult(outcome.done, outcome.failed)}
      </p>
    );
  }
  const B = profText.blockers;
  const line = (b: Blocker) => {
    switch (b.kind) {
      case "setup":
        return profText.missingLine(b.missing);
      case "no_materials":
        return B.no_materials;
      case "material_without_pages":
        return B.material_without_pages(b.fileName);
      case "translations_missing":
        return B.translations_missing(profText.language[b.language], b.count);
      case "unfinished_attempts":
        return B.unfinished_attempts(b.count);
      case "unscored_attempts":
        return B.unscored_attempts(b.count);
    }
  };
  return (
    <div role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
      <p className="mb-1 font-medium">{profText.blockersTitle}</p>
      <ul className="list-disc pl-5">
        {outcome.blockers.map((b, i) => (
          <li key={i}>{line(b)}</li>
        ))}
      </ul>
    </div>
  );
}
