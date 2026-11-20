"use client";

import { useState, useTransition } from "react";

import { CONFIDENCE_SCALE, type Confidence, type ConfidencePhase } from "@/lib/professor/confidence-core";

import { recordConfidenceAction } from "../../../../actions";
import { profText } from "../../../../text";
import { useGradingSession } from "./score-form";

/**
 * 확신 전·후 (confidence-core). 받을 단계(phase)는 서버가 정해 넘긴다. "전"을 적으면 서버가 다시 그리면서 단서를 보낸다.
 * "전"은 지금 열린 채점 기록 줄에 적히므로, 기록이 열리기를 기다렸다가 보낸다.
 */
export function ConfidencePanel({ attemptId, phase, confidence }: { attemptId: number; phase: ConfidencePhase | null; confidence: Confidence }) {
  const waitSession = useGradingSession();
  const [value, setValue] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (phase === null && confidence.before === null) return null; // 채점할 수 없는 답안지

  const record = () => {
    if (!phase || value === null) return setError(profText.confidenceErrors.invalid);
    if (!window.confirm(profText.confidenceConfirm(value))) return;
    setError(null);
    startTransition(async () => {
      if (phase === "before") await waitSession();
      const r = await recordConfidenceAction({ attemptId, phase, value });
      if (r.ok) setValue(null);
      else setError(profText.confidenceErrors[r.reason] ?? profText.confidenceErrors.error);
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-indigo-200 bg-indigo-50/50 p-5 text-sm">
      <h2 className="font-semibold">{profText.confidenceTitle}</h2>
      {confidence.before !== null && (
        <p className="text-zinc-700">
          {profText.confidenceBefore(confidence.before)} · {profText.confidenceAfter(confidence.after)}
        </p>
      )}
      {phase && (
        <>
          <p className="text-zinc-600">{phase === "before" ? profText.confidenceBeforeNote : profText.confidenceAfterNote}</p>
          <div className="flex flex-wrap items-center gap-3">
            <fieldset className="flex gap-2" aria-label={profText.confidenceTitle}>
              {CONFIDENCE_SCALE.map((n) => (
                <label key={n} className="flex items-center gap-1 rounded-md border border-zinc-300 bg-white px-3 py-1.5">
                  <input type="radio" name={`confidence-${phase}`} value={n} checked={value === n} disabled={pending} onChange={() => setValue(n)} />
                  {n}
                </label>
              ))}
            </fieldset>
            <button
              type="button"
              disabled={pending || value === null}
              onClick={record}
              className="rounded-md bg-zinc-900 px-4 py-1.5 font-medium text-white hover:bg-zinc-700 disabled:opacity-40"
            >
              {profText.confidenceRecord}
            </button>
          </div>
          <p className="text-xs text-zinc-500">{profText.confidenceScale}</p>
        </>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
