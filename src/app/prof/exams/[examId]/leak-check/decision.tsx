"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { LEAK_DECISIONS, type LeakDecision } from "@/lib/professor/leak-check-core";

import { changeExamStatusAction, decideLeakRunAction } from "../../../actions";
import { profText } from "../../../text";

/**
 * 소문항의 마지막 점검 회차에 교수의 선택 (leak-check-core decideLeakRunCore). 한 번 적으면 고칠 수 없어 적기 전에 한 번 더 묻는다.
 * 고른 뒤 이어지는 일은 이미 있는 기능이다: 묶음 바꾸기 → 설정 화면의 묶음 칸, 문항 고치기 → [다시 고치기](status-core reopen).
 * 서버가 다시 확인하므로 화면은 고를 수 있는지(runId)만 받아 버튼을 보인다.
 */
export function LeakDecision({
  examId,
  runId,
  decided,
  checking,
}: {
  examId: number;
  /** 지금 고를 수 있으면 대상 회차. */
  runId: number | null;
  decided: LeakDecision | null;
  checking: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const decide = (decision: LeakDecision) => {
    if (runId === null || !window.confirm(profText.leakDecideConfirm(profText.leakDecisions[decision]))) return;
    setError(null);
    startTransition(async () => {
      const r = await decideLeakRunAction({ runId, decision });
      if (!r.ok) setError(profText.leakDecideErrors[r.reason]);
    });
  };

  const reopen = () => {
    setError(null);
    startTransition(async () => {
      const r = await changeExamStatusAction({ examId, action: "reopen" });
      if (!r.ok) setError(r.reason === "not_ready" ? profText.statusErrors.conflict : profText.statusErrors[r.reason]);
    });
  };

  if (decided) {
    if (!checking) return null;
    if (decided === "change_bundle") {
      return (
        <p className="text-sm">
          <Link href={`/prof/exams/${examId}/setup`} className="font-medium underline">
            {profText.leakGoBundle}
          </Link>
          <span className="ml-2 text-xs text-zinc-500">{profText.leakGoBundleNote}</span>
        </p>
      );
    }
    if (decided === "edit_question") {
      return (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={pending}
              onClick={reopen}
              className="rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-medium hover:bg-zinc-100 disabled:opacity-40"
            >
              {profText.actions.reopen.label}
            </button>
            <span className="text-xs text-zinc-500">{profText.actions.reopen.note}</span>
          </div>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </div>
      );
    }
    return null;
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-zinc-50 p-3">
      <h4 className="text-sm font-semibold">{profText.leakDecideTitle}</h4>
      {runId === null ? (
        <p className="text-sm text-zinc-500">{checking ? profText.leakDecideStale : profText.leakDecideNotChecking}</p>
      ) : (
        <>
          <p className="text-xs text-zinc-500">{profText.leakDecideNote}</p>
          <div className="flex flex-wrap gap-2">
            {LEAK_DECISIONS.map((d) => (
              <button
                key={d}
                type="button"
                disabled={pending}
                onClick={() => decide(d)}
                className="rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-medium hover:bg-zinc-100 disabled:opacity-40"
              >
                {profText.leakDecisions[d]}
              </button>
            ))}
          </div>
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
