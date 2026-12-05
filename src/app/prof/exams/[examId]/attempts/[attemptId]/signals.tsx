"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

import { type CitedMaterial, citedLabel } from "@/app/exam/cited";
import type { DirectAsk, DirectAskReason } from "@/lib/professor/direct-ask-core";
import type { SheetClues } from "@/lib/professor/read/answer-sheet-clues";
import type { LegendKind, PageRef, SentenceSignal } from "@/lib/professor/signals-core";

import { markDirectAskAction, writeDirectAskResultAction } from "../../../../actions";
import { MessageLine } from "../../../../message-line";
import { profText } from "../../../../text";
import { reasonText, useAction } from "../../../../use-action";
import { AnswerHead } from "./answer-head";

type Materials = CitedMaterial[];

const pagesLabel = (pages: PageRef[], materials: Materials) =>
  pages.length === 0 ? profText.hlNoPages : citedLabel(pages, materials, { aiPage: profText.profPage, aiSection: profText.profSection, aiCited: profText.profCited });

/** 칠할 문장: AI 옮김·확인 답 어긋남은 늘, 채점 기준은 켠 기준(active)에 연결된 문장만. */
const marked = (s: SentenceSignal, active: number | null) => s.copiedTurns.length > 0 || s.mismatch || (active !== null && s.rubricIndex.includes(active));

/**
 * 하이라이트 칠하기 (signals-core). AI 옮김은 글자 대비를 해치지 않는 연한 바탕 + 점선 밑줄(사람의 몫은 약간 더 선명),
 * 켠 채점 기준은 파란 밑줄과 연한 하늘 바탕, 어긋남은 빨간 물결 밑줄. 여러 개가 겹칠 수 있다.
 * 기준 밑줄은 기본으로 숨기고, 교수가 오른쪽 기준 카드를 누른 동안만 그 기준의 문장에 긋는다.
 */
export function markClass(s: SentenceSignal, active: number | null = null): string {
  const out: string[] = [];
  if (s.copiedTurns.length > 0) {
    out.push(s.humanPart ? "bg-amber-200/70 border-b border-dashed border-amber-600" : "bg-amber-100/80 border-b border-dotted border-amber-400");
  }
  if (active !== null && s.rubricIndex.includes(active)) {
    out.push("border-b-2 border-sky-600 bg-sky-50/70");
  }
  if (s.mismatch) out.push("underline decoration-wavy decoration-red-600 underline-offset-4");
  if (out.length > 0) out.push("rounded-sm px-0.5 [box-decoration-break:clone]");
  return out.join(" ");
}

/** 하이라이트 범례: 답안지에 한 번만. 이 답안지에서 실제로 칠한 종류만 (signals-core legendKinds). 칠한 것이 없으면 그리지 않는다. */
export function Legend({ kinds }: { kinds: LegendKind[] }) {
  if (kinds.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-zinc-700">
      <span className="text-xs font-semibold text-zinc-600">{profText.legendTitle}</span>
      {kinds.includes("copied_strong") && (
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm border-b border-dashed border-amber-600 bg-amber-200/70" />
          {profText.hlLegendCopiedStrong}
        </span>
      )}
      {kinds.includes("copied_light") && (
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm border-b border-dotted border-amber-400 bg-amber-100/80" />
          {profText.hlLegendCopiedLight}
        </span>
      )}
      {kinds.includes("mismatch") && <span className="underline decoration-wavy decoration-red-600 underline-offset-4">{profText.hlLegendMismatch}</span>}
      {kinds.includes("first_look") && (
        <span>
          <FirstLookBadge /> {profText.hlLegendFirst}
        </span>
      )}
    </div>
  );
}

function FirstLookBadge() {
  return (
    <span className="mr-0.5 inline-block size-2 rounded-full bg-red-600 align-middle">
      <span className="sr-only">{profText.hlLegendFirst}</span>
    </span>
  );
}

type RubricCard = { name: string; description: string; points: number };

/** 상단 바(56px)와 sticky top-20(80px) 아래에 여유 16px를 둔 높이. 이보다 긴 열은 붙이지 않는다. */
const STICKY_ROOM = 96;

/**
 * 답안 열이 화면 높이 안에 다 들어가는지. 들어갈 때만 sticky를 켠다 (화면보다 긴 열을 붙이면 아래쪽이 기준 열 끝까지 가려진다).
 * 처음 그릴 때는 false (서버 HTML과 같게), 그다음 ResizeObserver·창 크기로 잰다.
 */
function useFitsViewport(ref: RefObject<HTMLElement | null>): boolean {
  const [fits, setFits] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setFits(el.offsetHeight <= window.innerHeight - STICKY_ROOM);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref]);
  return fits;
}

/**
 * 제출한 답안(하이라이트)과 채점 기준 (단서가 열린 뒤에만 서버가 이 컴포넌트를 쓴다). 칠한 문장을 누르면 아래에 근거가 열리고 그 자리까지 내린다.
 * 기준 카드를 누르면 그 기준에 연결된 문장에 밑줄을 긋고 카드를 강조한다 (한 소문항에서 하나만, 다시 누르면 끈다).
 * segments는 원문을 문장 조각으로 자른 것(signals-core.segmentAnswer). 맞추지 못했으면 null이고, 그때는 문장을 이어 보인다.
 */
export function AnswerWithSignals({
  meta,
  segments,
  sentences,
  state,
  clues,
  materials,
  rubric,
}: {
  /** 답안 칸 머리 오른쪽 (낸 시각 · 글자 수). 서버가 그린다. 라벨·[하이라이트 끄기]와 한 줄로 묶는 것은 AnswerHead. */
  meta: React.ReactNode;
  segments: { text: string; position: number | null }[] | null;
  sentences: SentenceSignal[];
  state: "made" | "not_made";
  clues: SheetClues;
  materials: Materials;
  rubric: RubricCard[];
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [active, setActive] = useState<number | null>(null);
  // 하이라이트는 늘 켠 채로 연다. 교수가 끄면 칠하지 않은 원문만 보인다 (화면에서만, 기록하지 않는다).
  const [shown, setShown] = useState(true);
  const made = state === "made";
  const showMarks = made && shown;
  const on = showMarks ? active : null;
  const byPosition = new Map(sentences.map((s) => [s.position, s]));
  const parts = segments ?? sentences.flatMap((s, i) => [...(i > 0 ? [{ text: " ", position: null }] : []), { text: s.body, position: s.position }]);
  const current = !showMarks || selected === null ? undefined : byPosition.get(selected);
  const hits = rubric.map((_, i) => sentences.filter((s) => s.rubricIndex.includes(i)).length);
  const pressRubric = (i: number) => {
    if (!shown) setShown(true);
    setActive(active === i && shown ? null : i);
  };
  const leftRef = useRef<HTMLDivElement>(null);
  const evidenceRef = useRef<HTMLElement>(null);
  const stick = useFitsViewport(leftRef);
  // 근거는 두 칸 아래에 열린다. 기준 열이 길면 화면 밖이라, 교수가 문장을 눌러 열거나 바꿀 때만 보일 만큼 내린다 (포커스는 누른 문장에 그대로).
  // 하이라이트를 껐다 켜거나 기준 카드를 눌러 근거가 다시 보일 때는 내리지 않는다: 문장을 누른 때만 scrollWanted를 세운다.
  const scrollWanted = useRef(false);
  const evidenceKey = current?.position ?? null;
  useEffect(() => {
    if (evidenceKey === null || !scrollWanted.current) return;
    scrollWanted.current = false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    evidenceRef.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [evidenceKey]);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
        {/* md:pt-px: 기준 상자의 윗테두리(1px)만큼 내려 답안 상자와 첫 기준 카드의 윗선을 맞춘다.
            stick: 이 열이 화면에 다 들어갈 때만 붙인다 (긴 답안을 붙이면 아래가 가려져 못 읽는다). */}
        <div ref={leftRef} className={`flex flex-col gap-3 md:self-start md:pt-px ${stick ? "md:sticky md:top-20" : ""}`}>
          <AnswerHead
            meta={meta}
            action={
              made && (
                <button type="button" onClick={() => setShown(!shown)} aria-pressed={!shown} className="btn btn-secondary btn-sm">
                  {shown ? profText.hlHide : profText.hlShow}
                </button>
              )
            }
          />
          <p className="min-h-24 whitespace-pre-wrap rounded-lg border border-zinc-200 bg-white p-5 text-base leading-7">
            {parts.map((p, i) => {
              const s = p.position === null ? undefined : byPosition.get(p.position);
              if (!showMarks || !s || !marked(s, on)) return <span key={i}>{p.text}</span>;
              const toggle = () => {
                const next = selected === s.position ? null : s.position;
                scrollWanted.current = next !== null;
                setSelected(next);
              };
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
                  title={profText.hlClickHint}
                  className={`cursor-pointer transition-colors hover:brightness-95 focus-visible:outline-2 focus-visible:outline-sky-600 ${markClass(s, on)} ${selected === s.position ? "ring-1 ring-zinc-700/70" : ""}`}
                >
                  {s.firstLook && <FirstLookBadge />}
                  {p.text}
                </span>
              );
            })}
          </p>
          {showMarks && !current && sentences.some((s) => marked(s, on)) && (
            <p className="text-xs text-zinc-500">{profText.hlInteractHint}</p>
          )}
          {current && <Evidence ref={evidenceRef} sentence={current} clues={clues} materials={materials} onClose={() => setSelected(null)} />}
          {made && !shown && <p className="text-xs text-zinc-600">{profText.hlOffNote}</p>}
          {state === "not_made" && <p className="text-xs text-zinc-600">{profText.hlNotMade}</p>}
        </div>
        <div className="rubric-box self-start">
          <div className="rubric-head">{profText.rubricTitle}</div>
          <ul className="flex flex-col gap-2 p-3">
            {rubric.map((r, i) => {
              const pressed = showMarks && active === i;
              const body = (
                <>
                  <span className="flex items-start justify-between gap-2 font-semibold">
                    <span>{r.name}</span>
                    <span className="points-badge">{profText.points(r.points)}</span>
                  </span>
                  {r.description && <span className="mt-1 block leading-6 text-zinc-600">{r.description}</span>}
                  {made && (
                    <span className={`mt-1 block text-sm font-medium tabular-nums ${hits[i] > 0 ? "text-sky-700" : "text-zinc-600"}`}>
                      {hits[i] > 0 ? profText.rubricHits(hits[i]) : profText.rubricNoHits}
                    </span>
                  )}
                </>
              );
              return (
                <li key={i}>
                  {made ? (
                    <button
                      type="button"
                      aria-pressed={pressed}
                      title={profText.rubricHint}
                      onClick={() => pressRubric(i)}
                      className={`w-full rounded-lg border p-4 text-left ${pressed ? "border-sky-600 bg-sky-50 ring-2 ring-sky-600/20" : "border-zinc-200 hover:border-sky-300"}`}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className="rounded-lg border border-zinc-200 p-4">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

/** 답안지 위쪽의 접힌 "확인 질문 (시험 전체)" (page.tsx FollowupRounds의 details id와 같다). */
const FOLLOWUP_ROUNDS_ID = "followup-rounds";

/** "확인 질문 전체 보기": 접힌 칸을 먼저 펼친다 (그다음 링크가 그 칸으로 건너뛴다). */
function openFollowupRounds() {
  const d = document.getElementById(FOLLOWUP_ROUNDS_ID);
  if (d instanceof HTMLDetailsElement) d.open = true;
}

function Evidence({
  ref,
  sentence,
  clues,
  materials,
  onClose,
}: {
  ref: React.Ref<HTMLElement>;
  sentence: SentenceSignal;
  clues: SheetClues;
  materials: Materials;
  onClose: () => void;
}) {
  const { followup, signals } = clues;
  return (
    <section ref={ref} className="flex scroll-mt-20 flex-col gap-3 rounded-md border border-zinc-300 bg-white p-4 text-sm shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="font-medium">{profText.hlEvidenceTitle(sentence.position)}</h4>
        <button type="button" onClick={onClose} className="link text-xs">
          {profText.hlClose}
        </button>
      </div>
      <p className="border-l-2 border-zinc-300 pl-3 text-zinc-700">{sentence.body}</p>
      {sentence.humanPart !== null && <p className="text-xs text-zinc-600">{profText.hlHumanPart(sentence.humanPart)}</p>}
      {sentence.rubric.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-sky-700">{profText.hlRubricTitle}</p>
          <ul className="flex flex-col gap-2">
            {sentence.rubric.map((r, i) => (
              <li key={i} className="rounded border border-sky-200 bg-sky-50/50 p-2">
                <p className="font-medium">{r.name}</p>
                {r.description && <p className="text-zinc-600">{r.description}</p>}
                <p className="mt-1 text-xs text-zinc-600">{pagesLabel(r.relatedPages, materials)}</p>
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
            {t.citedPages.length > 0 && <p className="text-xs text-zinc-600">{pagesLabel(t.citedPages, materials)}</p>}
          </div>
        );
      })}
      {sentence.mismatch && followup && (
        <div className="flex flex-col gap-1 rounded border border-red-200 bg-red-50/50 p-2">
          <p className="text-xs font-medium text-red-800">{profText.hlMismatchTitle}</p>
          <p>{followup.question}</p>
          <p className="whitespace-pre-wrap rounded bg-white p-2">
            <span className="mr-2 text-xs text-zinc-600">{profText.followupAnswer}</span>
            {followup.answer || <span className="text-zinc-600">{profText.noFollowupAnswer}</span>}
          </p>
          {signals.verdict && (
            <p className="text-zinc-700">
              <span className="mr-2 text-xs text-zinc-600">{profText.verdictTitle}</span>
              {profText.verdictNames[signals.verdict.verdict]} · {signals.verdict.reason}
            </p>
          )}
        </div>
      )}
      {sentence.mismatch &&
        clues.mismatchRounds
          .filter((r) => r.sentencePosition === sentence.position)
          .map((r) => (
            <div key={r.round} className="flex flex-col gap-1 rounded border border-red-200 bg-red-50/50 p-2">
              <p className="text-xs font-medium text-red-800">
                {profText.hlMismatchTitle} · {profText.followupRoundLabel(r.round)}
              </p>
              <p>{r.question}</p>
              <p className="whitespace-pre-wrap rounded bg-white p-2">
                <span className="mr-2 text-xs text-zinc-600">{profText.followupAnswer}</span>
                {r.answer || <span className="text-zinc-600">{profText.noFollowupAnswer}</span>}
              </p>
              <p className="text-zinc-700">
                <span className="mr-2 text-xs text-zinc-600">{profText.verdictTitle}</span>
                {r.reason}
              </p>
              <a href={`#${FOLLOWUP_ROUNDS_ID}`} onClick={openFollowupRounds} className="self-start text-xs font-medium text-brand-700 underline underline-offset-2">
                {profText.followupRoundsJump}
              </a>
            </div>
          ))}
    </section>
  );
}

/** 직접 물어볼 학생: 이유마다 체크, 체크한 줄에 결과 한 줄 (direct-ask-core). 둘 다 한 번 적으면 고정. */
export function DirectAskPanel({
  attemptId,
  reasons,
  asks,
  enabled,
  hints = {},
}: {
  attemptId: number;
  reasons: DirectAskReason[];
  asks: DirectAsk[];
  enabled: boolean;
  /** 이유 옆에 붙이는 참고 한 줄 (예: 회차 응시의 확인 답 일치가 안 맞음·일부 맞음일 때). 체크는 교수가 한다. */
  hints?: Partial<Record<DirectAskReason, string>>;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const { pending, message, run } = useAction();
  const shown = [...new Set<DirectAskReason>([...reasons, ...asks.map((a) => a.reason)])];
  const fail = (r: { reason: string }) => reasonText(profText.directAskErrors, r.reason);

  return (
    <section id="direct-ask" className="flex flex-col gap-3 card text-sm">
      <h2>{profText.directAskTitle}</h2>
      {!enabled && <p className="text-zinc-600">{profText.directAskLocked}</p>}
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
                    run(() => markDirectAskAction({ attemptId, reason }), { fail });
                  }}
                />
                {label}
              </label>
              {!ask && hints[reason] && <p className="pl-6 text-xs text-red-800">{hints[reason]}</p>}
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
                    className="input min-w-64 flex-1"
                  />
                  <button
                    type="button"
                    disabled={pending || (drafts[reason] ?? "").trim() === ""}
                    onClick={() => {
                      if (!window.confirm(profText.directAskResultConfirm)) return;
                      run(() => writeDirectAskResultAction({ attemptId, reason, result: drafts[reason] ?? "" }), {
                        ok: () => setDrafts({ ...drafts, [reason]: "" }),
                        fail,
                      });
                    }}
                    className="btn btn-primary"
                  >
                    {profText.directAskResultSave}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <MessageLine message={message} />
    </section>
  );
}
