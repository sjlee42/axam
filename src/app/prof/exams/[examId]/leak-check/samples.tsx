"use client";

import { useState, useTransition } from "react";

import type { FollowupSampleRow, MadeExample } from "@/lib/professor/followup-samples-core";

import { makeFollowupSamplesAction, setFollowupCommonAction } from "../../../actions";
import { profText, sampleText as T } from "../../../text";

/**
 * 소문항의 확인 질문 샘플 (followup-samples-core). [샘플 만들기]는 예시 답안과 그 확인 질문을 만들고, 질문만 목록에 쌓인다.
 * 예시 답안은 저장하지 않으므로 방금 만든 것만 이 화면에 보인다. 목록에서 공통 질문으로 고르거나 뺀다.
 * 서버가 다시 확인하므로 화면은 버튼을 보일지만 정한다.
 */
export function FollowupSamples({
  subquestionId,
  samples,
  make,
  canPick,
}: {
  subquestionId: number;
  samples: FollowupSampleRow[];
  /** 지금 만들 수 있으면 "ok", 아니면 버튼 대신 보일 까닭. */
  make: "ok" | "stale" | "not_checking";
  /** 작성 중·점검 중이면 공통 질문을 고르거나 뺄 수 있다. */
  canPick: boolean;
}) {
  const [examples, setExamples] = useState<MadeExample[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const runMake = () => {
    setError(null);
    startTransition(async () => {
      const r = await makeFollowupSamplesAction({ subquestionId });
      if (r.ok) setExamples(r.examples);
      else setError(T.makeErrors[r.reason]);
    });
  };

  const toggle = (sampleId: number, isCommon: boolean) => {
    setError(null);
    startTransition(async () => {
      const r = await setFollowupCommonAction({ sampleId, isCommon });
      if (!r.ok) setError(T.commonErrors[r.reason]);
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-md border border-zinc-200 p-4">
      <h3 className="font-medium">{T.title}</h3>
      <p className="text-sm text-zinc-600">{T.note}</p>
      <p className="text-xs text-amber-800">{T.quoteNote}</p>

      {make === "ok" ? (
        <div>
          <button
            type="button"
            onClick={runMake}
            disabled={pending}
            className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
          >
            {pending ? T.making : T.make}
          </button>
        </div>
      ) : (
        <p className="text-xs text-zinc-500">{make === "stale" ? T.makeHiddenStale : T.makeHiddenNotChecking}</p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      {examples?.map((ex, i) => (
        <div key={i} className="flex flex-col gap-1 rounded-md bg-zinc-50 px-3 py-2 text-sm">
          <span className="text-xs font-medium text-zinc-600">{T.exampleTitle(i + 1)}</span>
          <p>
            {ex.sentences.map((s, j) => {
              const quoted = ex.question.outcome === "saved" && ex.question.quoteIndex === j;
              return (
                <span key={j} className={quoted ? "bg-yellow-100 font-medium" : undefined} title={quoted ? T.quoted : undefined}>
                  {s}{" "}
                </span>
              );
            })}
          </p>
          {ex.question.outcome === "saved" ? (
            <p className="text-zinc-800">
              <span className="font-medium">{profText.followupKinds[ex.question.kind]}: </span>
              {ex.question.body}
            </p>
          ) : (
            <p className="text-zinc-500">{ex.question.outcome === "no_quote" ? T.noQuote : T.failed}</p>
          )}
        </div>
      ))}

      <h4 className="text-sm font-semibold">{T.listTitle(samples.length)}</h4>
      {samples.length === 0 ? (
        <p className="text-sm text-zinc-500">{T.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {samples.map((f) => (
            <li key={f.id} className={`flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm ${f.isCommon ? "border-emerald-300 bg-emerald-50" : "border-zinc-200"}`}>
              <p>
                {f.isCommon && <span className="mr-2 text-xs font-medium text-emerald-800">{T.common}</span>}
                <span className="text-zinc-600">{profText.followupKinds[f.kind]}: </span>
                <span className="whitespace-pre-wrap">{f.body}</span>
              </p>
              {canPick && (
                <button
                  type="button"
                  onClick={() => toggle(f.id, !f.isCommon)}
                  disabled={pending}
                  className="shrink-0 rounded-md border border-zinc-300 px-2 py-1 text-xs disabled:opacity-50"
                >
                  {f.isCommon ? T.unpick : T.pick}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
