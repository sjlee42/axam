"use client";

import { useState, useTransition } from "react";

import { actionsFor, isBackStep, type Blocker, type ExamAction } from "@/lib/professor/status-core";
import type { ExamStatus } from "@/lib/db-enums";

import { changeExamStatusAction } from "../../../actions";
import { profText } from "../../../text";

type Outcome = { kind: "error"; message: string } | { kind: "blockers"; blockers: Blocker[] } | { kind: "closed"; done: number; failed: number } | null;

/**
 * 상태 버튼 (status-core). 잠그거나 지우는 버튼은 한 번 더 묻는다. 되돌리기 버튼은 회색으로 둔다. 넘어가기 전에 갖출 것은 서버가 센 목록을 그대로 보여 준다.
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
    <section className="flex flex-col gap-3 card">
      <h2>{profText.statusTitle}</h2>
      <Steps status={status} />
      {actions.length > 0 && (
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
                  className={`btn ${isBackStep(action) ? "btn-secondary" : "btn-primary"}`}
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
      )}
      <Result outcome={outcome} />
    </section>
  );
}

// 1 작성 중 → 2 점검 중 → 3 준비 완료 → 4 응시 중 → 5 채점. 5단계는 채점 중(grading)과 채점 완료(graded)를 함께 나타낸다.
const STEPS = ["draft", "checking", "ready", "open", "grading"] as const satisfies readonly ExamStatus[];

function Steps({ status }: { status: ExamStatus }) {
  const current = status === "graded" ? STEPS.length - 1 : STEPS.indexOf(status as (typeof STEPS)[number]);
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {STEPS.map((step, i) => {
        const label = step === "grading" ? (status === "graded" ? `${profText.stepGrading} ${profText.stepDone}` : profText.stepGrading) : profText.examStatus[step];
        const state = i < current ? "past" : i === current ? "current" : "future";
        return (
          <li key={step} aria-current={state === "current" ? "step" : undefined} className="flex items-center gap-2">
            {i > 0 && <span className={state === "future" ? "text-zinc-300" : "text-zinc-400"}>→</span>}
            <span
              className={`flex size-6 items-center justify-center rounded-full text-xs font-semibold ${
                state === "current" ? "bg-blue-600 text-white" : state === "past" ? "bg-blue-100 text-blue-700" : "border border-zinc-300 text-zinc-400"
              }`}
            >
              {i + 1}
            </span>
            <span className={state === "current" ? "font-semibold text-zinc-900" : state === "past" ? "text-zinc-600" : "text-zinc-400"}>{label}</span>
          </li>
        );
      })}
    </ol>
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
      case "material_without_pages":
        return B.material_without_pages(b.fileName);
      case "materials_not_converted":
        return B.materials_not_converted;
      case "translations_missing":
        return B.translations_missing(profText.language[b.language], b.count);
      case "unfinished_attempts":
        return B.unfinished_attempts(b.count);
      case "unscored_attempts":
        return B.unscored_attempts(b.count);
      case "attempt_records":
        return B.attempt_records;
      case "grading_started":
        return B.grading_started;
    }
  };
  return (
    <div role="alert" className="notice notice-warn">
      <p className="mb-1 font-medium">{profText.blockersTitle}</p>
      <ul className="list-disc pl-5">
        {outcome.blockers.map((b, i) => (
          <li key={i}>{line(b)}</li>
        ))}
      </ul>
    </div>
  );
}
