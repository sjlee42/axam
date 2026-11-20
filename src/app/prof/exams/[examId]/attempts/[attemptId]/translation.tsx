"use client";

import { useState, useTransition } from "react";

import type { TermPair } from "@/lib/glossary";
import type { SheetSentence } from "@/lib/professor/read";
import type { SentenceSignal } from "@/lib/professor/signals-core";

import { retranslateSentenceAction, translateAttemptAction } from "../../../../actions";
import { profText } from "../../../../text";
import { markClass } from "./signals";

/**
 * 원문과 AI 번역을 문장마다 나란히 (C-5-5). 번역 확인 줄이 있는 문장은 학생의 답과 메모를 함께 보인다.
 * marks(답안 문장의 하이라이트)를 주면 원문과 번역문에 같은 표시를 칠한다 (FRD: 외국어 답안은 번역문의 대응 문장에도). 근거는 위 원문에서 연다.
 * terms: 이 칸에서 개념어 대응표의 용어로 옮긴 말 (학생 번역 확인 화면에 보인 것과 같다). 표 아래에 한 줄로.
 * retranslate: 끝난 응시면 번역이 있는 문장 옆에 [다시 번역] (문장마다 한 번). 다시 옮긴 문장은 앞 번역과 새 번역을 같이 보인다.
 */
export function SentencePairs({
  title,
  sentences,
  marks,
  terms,
  retranslate,
}: {
  title: string;
  sentences: SheetSentence[];
  marks?: SentenceSignal[];
  terms?: TermPair[];
  retranslate?: { examId: number; attemptId: number };
}) {
  const markOf = new Map((marks ?? []).map((m) => [m.position, markClass(m)]));
  if (sentences.length === 0) return <p className="text-sm text-zinc-500">{profText.sheetNoSentences}</p>;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <span className="font-medium text-zinc-600">{title}</span>
      <div className="overflow-hidden rounded-md border border-zinc-200">
        <div className="hidden grid-cols-2 gap-4 bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-500 md:grid">
          <span>{profText.sheetOriginal}</span>
          <span>{profText.sheetKo}</span>
        </div>
        <ol>
          {sentences.map((s) => (
            <li key={s.position} className={`border-t border-zinc-100 px-3 py-2 first:border-t-0 ${s.check ? "bg-amber-50" : ""}`}>
              <div className="grid gap-1 md:grid-cols-2 md:gap-4">
                <p className="whitespace-pre-wrap text-zinc-700">
                  <span className={markOf.get(s.position)}>{s.original}</span>
                </p>
                <div className="flex flex-col gap-1">
                  {s.earlierKo.map((ko, i) => (
                    <p key={i} className="whitespace-pre-wrap text-zinc-500">
                      <span className="mr-1 text-xs font-medium">{profText.sheetEarlierKo}</span>
                      {ko}
                    </p>
                  ))}
                  <p className="whitespace-pre-wrap">
                    {s.earlierKo.length > 0 && <span className="mr-1 text-xs font-medium text-zinc-500">{profText.sheetRetranslatedKo}</span>}
                    {s.ko ? <span className={markOf.get(s.position)}>{s.ko}</span> : <span className="text-zinc-400">{profText.sheetNoKo}</span>}
                  </p>
                  {s.ko && s.earlierKo.length === 0 && retranslate && <RetranslateButton {...retranslate} sentenceId={s.sentenceId} />}
                  {s.earlierKo.length > 0 && (
                    <p className="text-xs text-zinc-500">
                      {profText.sheetRetranslateDoubt}{" "}
                      <a href="#direct-ask" className="underline hover:text-zinc-800">
                        {profText.sheetRetranslateDoubtLink}
                      </a>
                    </p>
                  )}
                </div>
              </div>
              {s.check && (
                <div className="mt-2 flex flex-col gap-1 border-l-2 border-amber-400 pl-3 text-xs text-amber-900">
                  <p className="font-medium">{profText.sheetCheck(s.check.agrees)}</p>
                  <p>
                    {profText.sheetCheckBack}: {s.check.backTranslation}
                  </p>
                  {s.check.memo && (
                    <p>
                      {profText.sheetCheckMemo}: {s.check.memo}
                      {s.check.memoKo && ` → ${profText.sheetCheckMemoKo}: ${s.check.memoKo}`}
                    </p>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      </div>
      {terms && terms.length > 0 && (
        <p className="text-xs text-zinc-600">
          {profText.sheetTerms}: {terms.map((t) => `${t.source} → ${t.ko}`).join(", ")}
        </p>
      )}
    </div>
  );
}

/** 문장 하나의 [다시 번역]. 넣었으면 서버가 답안지를 다시 그린다. */
function RetranslateButton({ examId, attemptId, sentenceId }: { examId: number; attemptId: number; sentenceId: number }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = () => {
    setError(null);
    startTransition(async () => {
      const r = await retranslateSentenceAction({ examId, attemptId, sentenceId });
      if (!r.ok) setError(profText.sheetRetranslateErrors[r.reason] ?? profText.sheetRetranslateErrors.error);
    });
  };
  return (
    <div className="flex items-center gap-2 text-xs">
      <button type="button" disabled={pending} onClick={run} className="rounded border border-zinc-300 bg-white px-2 py-0.5 text-zinc-700 hover:bg-zinc-100 disabled:opacity-40">
        {pending ? profText.sheetRetranslateWorking : profText.sheetRetranslateButton}
      </button>
      {error && (
        <span role="alert" className="text-red-700">
          {error}
        </span>
      )}
    </div>
  );
}

/** 번역이 빠진 문장이 있을 때 [번역 만들기] (끝난 응시만). */
export function TranslateAttemptButton({ examId, attemptId, missing }: { examId: number; attemptId: number; missing: number }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const run = () => {
    setMessage(null);
    startTransition(async () => {
      const r = await translateAttemptAction({ examId, attemptId });
      if (r.ok) setMessage({ ok: r.failed === 0, text: profText.sheetTranslateDone(r.translated, r.failed) });
      else setMessage({ ok: false, text: profText.sheetTranslateErrors[r.reason] });
    });
  };
  return (
    <div className="flex flex-col gap-2 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p>{profText.sheetMissing(missing)}</p>
      <div className="flex items-center gap-3">
        <button type="button" disabled={pending} onClick={run} className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
          {profText.sheetTranslateButton}
        </button>
        {pending && <span className="text-zinc-600">{profText.sheetTranslateWorking}</span>}
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-emerald-700" : "text-red-700"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
