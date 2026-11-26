"use client";

import { useState, useTransition } from "react";

import { actionEmphasis, actionsFor, type Blocker, type ExamAction } from "@/lib/professor/status-core";
import type { ExamStatus } from "@/lib/db-enums";

import { changeExamStatusAction } from "../../../actions";
import { profText } from "../../../text";
import { SETUP_ANCHORS } from "./setup-anchors";

type Outcome = { kind: "error"; message: string } | { kind: "blockers"; blockers: Blocker[] } | { kind: "closed"; done: number; failed: number } | null;

/**
 * 상태 버튼 (status-core). 단계 줄은 화면 맨 위(exam-header.tsx)에 있다. 문항 설정·누수 점검·학생 목록이 모두 이 칸을 맨 위에 둔다. 잠그거나 지우는 버튼은 한 번 더 묻는다. 되돌리기 버튼은 회색으로 둔다. 넘어가기 전에 갖출 것은 서버가 센 목록을 그대로 보여 준다.
 * 저장하지 않은 고침이 있으면 [선택 완료]를 막는다 (서버는 저장된 내용으로 판단한다).
 * 버튼 아래 한 줄은 확인 대화상자와 겹치지 않는 것만 (없는 버튼은 비운다).
 */
export function StatusPanel({
  examId,
  status,
  unfinishedAttempts,
  dirty,
  setupSessionId,
  unscoredAttempts,
}: {
  examId: number;
  status: ExamStatus;
  unfinishedAttempts: number;
  dirty: boolean;
  /** 문항 설정 화면만 넘긴다 ([선택 완료]에 작업 시간 기록을 붙인다). 다른 화면은 서버 컴포넌트라 함수를 넘길 수 없다. */
  setupSessionId?: () => number | null;
  /** 학생 목록만 넘긴다: 미채점 응시가 남았으면 [채점 완료]를 회색으로 (status-core actionEmphasis). 다른 화면은 지금처럼. */
  unscoredAttempts?: number;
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
      const sessionId = action === "select_done" ? (setupSessionId?.() ?? null) : null;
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
    <section id={SETUP_ANCHORS.status} className="flex flex-col gap-4 card">
      <h2>{profText.statusTitle}</h2>
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {actions.map((action) => {
            const blockedByDirty = action === "select_done" && dirty;
            const closeAgain = action === "close" && status === "grading";
            const note = blockedByDirty ? profText.saveFirst : closeAgain ? profText.closeAgain(unfinishedAttempts) : profText.actions[action].note;
            return (
              <div key={action} className="flex max-w-xs flex-col gap-1">
                <button
                  type="button"
                  disabled={pending || blockedByDirty}
                  onClick={() => run(action)}
                  className={`btn ${actionEmphasis(action, unscoredAttempts) === "secondary" ? "btn-secondary" : "btn-primary"}`}
                >
                  {profText.actions[action].label}
                </button>
                {note && <p className="text-xs text-zinc-500">{note}</p>}
              </div>
            );
          })}
        </div>
      )}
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
