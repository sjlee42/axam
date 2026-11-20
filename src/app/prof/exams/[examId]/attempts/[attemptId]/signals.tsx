"use client";

import { useState, useTransition } from "react";

import { citedLabel } from "@/app/exam/cited";
import type { DirectAsk, DirectAskReason } from "@/lib/professor/direct-ask-core";
import type { SheetClues } from "@/lib/professor/read";
import type { PageRef, SentenceSignal } from "@/lib/professor/signals-core";

import { markDirectAskAction, writeDirectAskResultAction } from "../../../../actions";
import { profText } from "../../../../text";

type Materials = { materialId: number; title: string }[];

const pagesLabel = (pages: PageRef[], materials: Materials) =>
  pages.length === 0 ? profText.hlNoPages : citedLabel(pages, materials, { aiPage: profText.profPage, aiCited: profText.profCited });

const marked = (s: SentenceSignal) => s.rubric.length > 0 || s.copiedTurns.length > 0 || s.mismatch;

/** 하이라이트 칠하기 (signals-core). 기준 관련은 밑줄, AI 옮김은 바탕(사람의 몫이면 진하게), 어긋남은 물결 밑줄. 여러 개가 겹칠 수 있다. */
export function markClass(s: SentenceSignal): string {
  const out: string[] = [];
  if (s.copiedTurns.length > 0) out.push(s.humanPart ? "bg-amber-300" : "bg-amber-100");
  if (s.rubric.length > 0) out.push("border-b-2 border-sky-500");
  if (s.mismatch) out.push("underline decoration-wavy decoration-red-600 underline-offset-4");
  return out.join(" ");
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-600">
      <span className="border-b-2 border-sky-500">{profText.hlLegendRubric}</span>
      <span className="bg-amber-300">{profText.hlLegendCopiedStrong}</span>
      <span className="bg-amber-100">{profText.hlLegendCopiedLight}</span>
      <span className="underline decoration-wavy decoration-red-600 underline-offset-4">{profText.hlLegendMismatch}</span>
      <span>
        <FirstLookBadge /> {profText.hlLegendFirst}
      </span>
    </div>
  );
}

function FirstLookBadge() {
  return (
    <span aria-label={profText.hlLegendFirst} className="mr-0.5 inline-block size-2 rounded-full bg-red-600 align-middle" />
  );
}

/**
 * 제출한 답안을 하이라이트와 함께 보인다 (단서가 열린 뒤에만 서버가 이 컴포넌트를 쓴다). 칠한 문장을 누르면 아래에 근거가 열린다.
 * segments는 원문을 문장 조각으로 자른 것(signals-core.segmentAnswer). 맞추지 못했으면 null이고, 그때는 문장을 이어 보인다.
 */
export function AnswerWithSignals({
  segments,
  sentences,
  state,
  clues,
  materials,
}: {
  segments: { text: string; position: number | null }[] | null;
  sentences: SentenceSignal[];
  state: "made" | "not_made" | "hidden";
  clues: SheetClues;
  materials: Materials;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const byPosition = new Map(sentences.map((s) => [s.position, s]));
  const parts = segments ?? sentences.flatMap((s, i) => [...(i > 0 ? [{ text: " ", position: null }] : []), { text: s.body, position: s.position }]);
  const current = selected === null ? undefined : byPosition.get(selected);

  return (
    <div className="flex flex-col gap-2">
      {state === "made" && <Legend />}
      {state === "not_made" && <p className="text-xs text-zinc-500">{profText.hlNotMade}</p>}
      <p className="min-h-24 whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-4 leading-relaxed">
        {parts.map((p, i) => {
          const s = p.position === null ? undefined : byPosition.get(p.position);
          if (!s || !marked(s)) return <span key={i}>{p.text}</span>;
          const toggle = () => setSelected(selected === s.position ? null : s.position);
          // 버튼(inline-block)은 줄을 넘기지 못해 긴 문장이 덩어리로 떨어진다. 글 줄을 그대로 두려고 span에 버튼 역할을 준다.
          return (
            <span
              key={i}
              role="button"
              tabIndex={0}
              onClick={toggle}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  toggle();
                }
              }}
              aria-expanded={selected === s.position}
              className={`cursor-pointer ${markClass(s)} ${selected === s.position ? "outline-2 outline-zinc-900" : ""}`}
            >
              {s.firstLook && <FirstLookBadge />}
              {p.text}
            </span>
          );
        })}
      </p>
      {state === "made" && <p className="text-xs text-zinc-500">{profText.hlNote}</p>}
      {current && <Evidence sentence={current} clues={clues} materials={materials} onClose={() => setSelected(null)} />}
    </div>
  );
}

function Evidence({ sentence, clues, materials, onClose }: { sentence: SentenceSignal; clues: SheetClues; materials: Materials; onClose: () => void }) {
  const { followup, signals } = clues;
  return (
    <section className="flex flex-col gap-3 rounded-md border border-zinc-300 bg-white p-4 text-sm shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="font-medium">{profText.hlEvidenceTitle(sentence.position)}</h4>
        <button type="button" onClick={onClose} className="text-xs text-zinc-500 hover:underline">
          {profText.hlClose}
        </button>
      </div>
      <p className="border-l-2 border-zinc-300 pl-3 text-zinc-700">{sentence.body}</p>
      {sentence.humanPart !== null && <p className="text-xs text-zinc-500">{profText.hlHumanPart(sentence.humanPart)}</p>}
      {sentence.rubric.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-sky-700">{profText.hlRubricTitle}</p>
          <ul className="flex flex-col gap-2">
            {sentence.rubric.map((r, i) => (
              <li key={i} className="rounded border border-sky-200 bg-sky-50/50 p-2">
                <p className="font-medium">{r.name}</p>
                {r.description && <p className="text-zinc-600">{r.description}</p>}
                <p className="mt-1 text-xs text-zinc-500">{pagesLabel(r.relatedPages, materials)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {sentence.copiedTurns.map((n) => {
        const t = clues.aiTurns[n - 1];
        if (!t) return null;
        return (
          <div key={n} className="flex flex-col gap-1 rounded border border-amber-200 bg-amber-50/50 p-2">
            <p className="text-xs font-medium text-amber-800">{profText.hlCopiedTitle(n)}</p>
            <p className="whitespace-pre-wrap">{t.question}</p>
            {t.reply && <p className="whitespace-pre-wrap rounded bg-white p-2 text-zinc-700">{t.reply}</p>}
            {t.citedPages.length > 0 && <p className="text-xs text-zinc-500">{pagesLabel(t.citedPages, materials)}</p>}
          </div>
        );
      })}
      {sentence.mismatch && followup && (
        <div className="flex flex-col gap-1 rounded border border-red-200 bg-red-50/50 p-2">
          <p className="text-xs font-medium text-red-800">{profText.hlMismatchTitle}</p>
          <p>{followup.question}</p>
          <p className="whitespace-pre-wrap rounded bg-white p-2">
            <span className="mr-2 text-xs text-zinc-400">{profText.followupAnswer}</span>
            {followup.answer || <span className="text-zinc-400">{profText.noFollowupAnswer}</span>}
          </p>
          {signals.verdict && (
            <p className="text-zinc-700">
              <span className="mr-2 text-xs text-zinc-500">{profText.verdictTitle}</span>
              {profText.verdictNames[signals.verdict.verdict]} · {signals.verdict.reason}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** 직접 물어볼 학생: 이유마다 체크, 체크한 줄에 결과 한 줄 (direct-ask-core). 둘 다 한 번 적으면 고정. */
export function DirectAskPanel({
  attemptId,
  reasons,
  asks,
  enabled,
}: {
  attemptId: number;
  reasons: DirectAskReason[];
  asks: DirectAsk[];
  enabled: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const shown = [...new Set<DirectAskReason>([...reasons, ...asks.map((a) => a.reason)])];

  const run = (call: () => Promise<{ ok: boolean; reason?: string }>, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      const r = await call();
      if (r.ok) after?.();
      else setError(profText.directAskErrors[r.reason ?? "error"] ?? profText.directAskErrors.error);
    });
  };

  return (
    <section id="direct-ask" className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5 text-sm">
      <h2 className="font-semibold">{profText.directAskTitle}</h2>
      <p className="text-zinc-600">{enabled ? profText.directAskNote : profText.directAskLocked}</p>
      <ul className="flex flex-col gap-3">
        {shown.map((reason) => {
          const ask = asks.find((a) => a.reason === reason);
          const label = profText.directAskReasons[reason];
          return (
            <li key={reason} className="flex flex-col gap-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={ask !== undefined}
                  disabled={!enabled || pending || ask !== undefined}
                  onChange={() => {
                    if (!window.confirm(profText.directAskMarkConfirm(label))) return;
                    run(() => markDirectAskAction({ attemptId, reason }));
                  }}
                />
                {label}
              </label>
              {ask && ask.result !== null && <p className="pl-6 text-zinc-700">{profText.directAskResult(ask.result)}</p>}
              {ask && ask.result === null && enabled && (
                <div className="flex flex-wrap gap-2 pl-6">
                  <input
                    type="text"
                    maxLength={200}
                    value={drafts[reason] ?? ""}
                    onChange={(e) => setDrafts({ ...drafts, [reason]: e.target.value })}
                    placeholder={profText.directAskResultPlaceholder}
                    disabled={pending}
                    className="min-w-64 flex-1 rounded-md border border-zinc-300 px-3 py-1.5"
                  />
                  <button
                    type="button"
                    disabled={pending || (drafts[reason] ?? "").trim() === ""}
                    onClick={() => {
                      if (!window.confirm(profText.directAskResultConfirm)) return;
                      run(() => writeDirectAskResultAction({ attemptId, reason, result: drafts[reason] ?? "" }), () => setDrafts({ ...drafts, [reason]: "" }));
                    }}
                    className="rounded-md bg-zinc-900 px-4 py-1.5 font-medium text-white hover:bg-zinc-700 disabled:opacity-40"
                  >
                    {profText.directAskResultSave}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
