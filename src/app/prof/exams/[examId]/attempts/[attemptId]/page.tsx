import Link from "next/link";
import { Suspense } from "react";

import { type CitedMaterial, citedLabel } from "@/app/exam/cited";
import { PassageMarkdown } from "@/app/passage-markdown";
import { directAskReasons } from "@/lib/professor/direct-ask-core";
import { canGrade } from "@/lib/professor/grading-core";
import { awayMs, awaySpans, buildTimeline, subSummary, type AwaySpan, type ProcessTurn, type SubSummary, type TimelineItem } from "@/lib/professor/process-core";
import { getAnswerSheet } from "@/lib/professor/read/answer-sheet";
import { minutesSinceStart, type SheetSubquestion } from "@/lib/professor/sheet-core";
import type { SheetClues, SheetRounds } from "@/lib/professor/read/answer-sheet-clues";
import { legendKinds, segmentAnswer, type VerdictTally } from "@/lib/professor/signals-core";

import { NotFound, ProfBar, ProfLoading, professorOrProblem } from "../../../../parts";
import { profText } from "../../../../text";
import { VerdictBadge, VerdictTallyBadges } from "../../../../verdict-badge";
import { AnswerHead } from "./answer-head";
import { ExcludeHighlights } from "./exclude-highlights";
import { GradingPanel, type PanelRow } from "./grading-panel";
import { GradingSession, SheetNav } from "./score-form";
import { SheetWorkspaceProvider, SubquestionSlot, SubquestionViewBar } from "./sheet-workspace";
import { AnswerWithSignals, DirectAskPanel, Legend } from "./signals";
import { SentencePairs, TranslateAttemptButton } from "./translation";

/** 시계 시각 (title로만 보인다. 화면 글은 '시작 후 n분'). */
const clock = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit" });
/** 요약의 응시 시간 한 곳에만 쓰는 시·분. */
const hm = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

/** [번역 만들기]가 답안 칸마다 번역을 기다린다 (Claude 30초, 실패하면 한 번 더). */
export const maxDuration = 120;

// S5 답안지. 순서: 머리 → [필요할 때만 안내 → 접힌 줄(응시 요약 · 확인 질문(시험 전체)) → 칠한 것만 범례 → 소문항들 | 점수 칸] → 직접 물어볼 학생.
// 소문항마다: 제출한 원문(하이라이트) + 채점 기준(누르면 연결된 문장에 밑줄) → 번역 → 시험 AI 대화(접힘) → 작성 과정(접힘).
// 점수는 오른쪽에 붙은 "점수" 칸 하나에 소문항마다 한 줄 (grading-panel.tsx). 좁은 화면(xl 미만)에서는 소문항들 위에 놓인다.
// 확인 답 일치와 하이라이트 3종·근거는 signals-core, 작성 과정·요약은 process-core가 계산하고 단서와 같이 연다.
// 요약·작성 과정의 숫자는 기록이다 (점수에 넣지 않는다). AI가 점수를 제안하거나 미리 채우지 않는다.
// 그 시험의 하이라이트가 다 준비되기 전에는 원문만 읽기로 보이고 채점 기록·점수 칸을 열지 않는다 (grading-core, 보안 점검 중요 7).
export default function AnswerSheetPage({ params }: PageProps<"/prof/exams/[examId]/attempts/[attemptId]">) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
        <Sheet params={params} />
      </Suspense>
    </main>
  );
}

async function Sheet({ params }: { params: Promise<{ examId: string; attemptId: string }> }) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const p = await params;
  const sheet = await getAnswerSheet(professor, Number(p.examId), Number(p.attemptId));
  if (!sheet) return <NotFound name={professor.name} />;
  const { exam, attempt, highlightsGate, questions, clues, translation, verdictTally, followupRounds, directAsks, materials, process, submitted, neighbors } = sheet;
  const subLabel = new Map(
    questions.flatMap((q) =>
      q.subquestions.map((s) => [s.subquestionId, questions.length > 1 ? `${profText.question(q.position)} · ${profText.subquestion(s.position)}` : profText.subquestion(s.position)] as const),
    ),
  );
  const gradable = canGrade(exam.status, attempt.status);
  const notReady = gradable && highlightsGate.pending > 0;
  const grading = gradable && !notReady;
  const retranslate = attempt.status === "completed" ? { examId: exam.id, attemptId: attempt.attemptId } : undefined;

  // 작성 과정·요약 (단서가 열려 있을 때만)
  const spans = process ? awaySpans(process.away, attempt.attemptId) : [];
  const turnsOf = (s: SheetSubquestion): ProcessTurn[] => {
    const answerId = s.answer?.answerId;
    if (answerId === undefined) return [];
    return (clues?.get(s.subquestionId)?.aiTurns ?? []).map((t) => ({ answerId, outcome: t.outcome, createdAt: t.createdAt }));
  };
  const allSubs = questions.flatMap((q) => q.subquestions);
  // 소문항이 열린 때: 순서대로 풀기면 앞 소문항을 낸 때(첫 소문항은 시작), 아니면 시작
  const openedAt = new Map<number, string | null>();
  allSubs.reduce<string | null>((prevLock, s) => {
    openedAt.set(s.subquestionId, exam.sequential ? prevLock : attempt.startedAt);
    return s.answer?.lockedAt ?? null;
  }, attempt.startedAt);
  const summaries = new Map<number, SubSummary>();
  if (process) {
    for (const s of allSubs) {
      if (!s.answer) continue;
      summaries.set(
        s.subquestionId,
        subSummary({
          answerId: s.answer.answerId,
          subquestionId: s.subquestionId,
          turns: turnsOf(s),
          revisions: process.revisions,
          away: spans,
          sentences: clues?.get(s.subquestionId)?.signals.sentences ?? [],
        }),
      );
    }
  }
  const panelRows: PanelRow[] = allSubs.map((s) => ({
    subquestionId: s.subquestionId,
    label: subLabel.get(s.subquestionId) ?? profText.subquestion(s.position),
    maxPoints: s.maxPoints,
    answerId: s.answer?.answerId ?? null,
    current: s.answer?.current ?? null,
    history: s.answer?.history ?? [],
  }));
  // 채점할 수 없을 때는 넣은 점수가 있을 때만 읽기로 보인다.
  const panelShown = grading || panelRows.some((r) => r.current !== null || r.history.length > 0);
  const legend = clues ? legendKinds([...clues.values()].map((c) => c.signals)) : [];

  return (
    <>
      <ProfBar name={professor.name} />
      <div className="page xl:max-w-7xl">
        <nav className="subnav flex flex-wrap items-center justify-between gap-3">
          <Link href={`/prof/exams/${exam.id}`}>{profText.backToRoster}</Link>
          <SheetNav
            examId={exam.id}
            prev={neighbors.prev}
            next={neighbors.next}
            index={neighbors.index}
            total={neighbors.total}
            unscoredLeft={exam.status === "grading" ? neighbors.unscoredLeft : null}
          />
        </nav>
        <header className="page-header">
          <h1 className="font-mono">{attempt.pseudonym}</h1>
          <span className="text-sm text-zinc-600">
            {exam.title} · {profText.attemptStatus[attempt.status]}
            {attempt.language && ` · ${profText.language[attempt.language]}`}
          </span>
        </header>
        <GradingSession attemptId={attempt.attemptId} enabled={grading}>
          <SheetWorkspaceProvider
            examId={exam.id}
            prevAttemptId={neighbors.prev}
            nextAttemptId={neighbors.next}
            items={panelRows.map((r) => ({ subquestionId: r.subquestionId, label: r.label }))}
          >
            {/*
              두 칸 배치는 머리 바로 아래에서 시작한다: 왼쪽 열 = [안내·접힌 줄·범례](1행) + [소문항들](2행), 오른쪽 = 점수 칸(두 행에 걸쳐 붙는다).
              접힌 요약·확인 질문을 펼쳐도 점수 칸이 밀려 내려가지 않는다. 2행을 1fr로 두어 점수 칸이 길어도 1행이 늘지 않게 한다.
              xl 미만에서는 DOM 순서대로 [안내·접힌 줄] → 점수 칸 → 소문항들.
            */}
            <div className={`grid items-start gap-6 ${panelShown ? "xl:grid-cols-[minmax(0,1fr)_18rem] xl:grid-rows-[auto_1fr]" : ""}`}>
            <div className="flex min-w-0 flex-col gap-6 empty:hidden xl:col-start-1 xl:row-start-1">
              {!gradable && (
                <p className="notice notice-warn">
                  {profText.gradingLocked(profText.examStatus[exam.status], profText.attemptStatus[attempt.status])}
                </p>
              )}
              {notReady && (
                <div className="notice notice-warn flex flex-col gap-3">
                  <p>{profText.highlightsPendingNote(highlightsGate.pending, highlightsGate.mineReady)}</p>
                  {!highlightsGate.mineReady && <ExcludeHighlights attemptId={attempt.attemptId} />}
                </div>
              )}
              {attempt.highlightsExcluded && <p className="notice notice-info">{profText.highlightsExcludedNote}</p>}
              {attempt.translationCheckMissed && <p className="notice notice-warn">{profText.translationCheckMissedNote}</p>}
              {process && (
                <SummaryCard
                  startedAt={attempt.startedAt}
                  submitted={submitted}
                  spans={spans}
                  rounds={followupRounds}
                  tally={followupRounds || !verdictTally || !hasTally(verdictTally) ? null : verdictTally}
                  rows={allSubs.map((s) => ({
                    subquestionId: s.subquestionId,
                    label: subLabel.get(s.subquestionId) ?? profText.subquestion(s.position),
                    summary: summaries.get(s.subquestionId) ?? null,
                    highlights: clues?.get(s.subquestionId)?.signals.highlights ?? "not_made",
                  }))}
                />
              )}
              {followupRounds && <FollowupRounds rounds={followupRounds} subLabel={subLabel} />}
              {legend.length > 0 && (
                <div className="card py-3">
                  <Legend kinds={legend} />
                </div>
              )}
              {translation && translation.missing > 0 && attempt.status === "completed" && (
                <TranslateAttemptButton examId={exam.id} attemptId={attempt.attemptId} missing={translation.missing} />
              )}
            </div>
            {panelShown && (
              <aside className="flex flex-col gap-2 self-start xl:sticky xl:top-20 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
                <GradingPanel
                  examId={exam.id}
                  rows={panelRows}
                  editable={grading}
                  next={neighbors.nextUnscored !== null ? { kind: "attempt", attemptId: neighbors.nextUnscored } : { kind: "roster" }}
                />
                <a href="#direct-ask" className="link px-1 text-sm">
                  {profText.directAskSummary(directAsks.map((d) => profText.directAskReasons[d.reason]))}
                </a>
              </aside>
            )}
            <div className="flex min-w-0 flex-col gap-6 xl:col-start-1 xl:row-start-2">
              <SubquestionViewBar />
              {questions.map((q) => (
                <section key={q.position} className="flex flex-col gap-4">
                  {questions.length > 1 && <h2>{profText.question(q.position)}</h2>}
                  <details className="card py-3 text-sm text-zinc-700">
                    <summary className="cursor-pointer font-medium">제시문</summary>
                    <PassageMarkdown text={q.passage} className="mt-3" />
                  </details>
                  {q.subquestions.map((s) => {
                    const c = clues?.get(s.subquestionId);
                    const meta = <AnswerMeta sub={s} startedAt={attempt.startedAt} />;
                    const tr = translation?.bySubquestion.get(s.subquestionId);
                    const sum = summaries.get(s.subquestionId);
                    return (
                      <SubquestionSlot key={s.subquestionId} subquestionId={s.subquestionId}>
                        <article id={`sq-${s.subquestionId}`} className="flex flex-col gap-4 card">
                        <div className="flex flex-col gap-1 rounded-lg border border-brand-100 bg-brand-50/60 p-4">
                          <h3 className="text-xl font-bold">{profText.subquestion(s.position)}</h3>
                          <PassageMarkdown text={s.prompt} className="text-[0.9375rem] leading-7 text-ink" />
                        </div>
                        {s.answer && s.answer.body && c && c.signals.sentences.length > 0 ? (
                          <AnswerWithSignals
                            meta={meta}
                            segments={segmentAnswer(s.answer.body, c.signals.sentences)}
                            sentences={c.signals.sentences}
                            state={c.signals.highlights}
                            clues={c}
                            materials={materials}
                            rubric={s.rubric}
                          />
                        ) : (
                          <PlainAnswer sub={s} meta={meta} />
                        )}
                        {s.answer && tr && (
                          <SentencePairs title={profText.sheetTranslationTitle} sentences={tr.answer} marks={c?.signals.sentences} terms={tr.answerTerms} retranslate={retranslate} />
                        )}
                        {c && <AiDialogue turns={c.aiTurns} startedAt={attempt.startedAt} materials={materials} />}
                        {c?.followup && !followupRounds && <LegacyFollowup clues={c} />}
                        {process && s.answer && (
                          <ProcessLog
                            items={buildTimeline({
                              answerId: s.answer.answerId,
                              subquestionId: s.subquestionId,
                              openedAt: openedAt.get(s.subquestionId) ?? null,
                              lockedAt: s.answer.lockedAt,
                              revisions: process.revisions,
                              turns: turnsOf(s),
                              away: spans,
                            })}
                            startedAt={attempt.startedAt}
                            pastes={sum?.pastes ?? 0}
                            away={sum?.away ?? 0}
                          />
                        )}
                        {c && tr?.followup?.length ? (
                          <SentencePairs title={profText.sheetFollowupTranslation} sentences={tr.followup} terms={tr.followupTerms ?? undefined} retranslate={retranslate} />
                        ) : null}
                        </article>
                      </SubquestionSlot>
                    );
                  })}
                </section>
              ))}
            </div>
          </div>
          </SheetWorkspaceProvider>
        </GradingSession>
        <DirectAskPanel
          attemptId={attempt.attemptId}
          reasons={directAskReasons(attempt.language)}
          asks={directAsks}
          enabled={attempt.status === "completed"}
          hints={directAskHints(followupRounds)}
        />
      </div>
    </>
  );
}

/** 답안 칸 머리(AnswerHead)의 오른쪽 한 덩어리: '낸 시각 · 시작 후 21분 · 194 / 300자'. 분량을 넘으면 그 부분만 빨강. 답이 없으면 그리지 않는다. */
function AnswerMeta({ sub: s, startedAt }: { sub: SheetSubquestion; startedAt: string | null }) {
  if (!s.answer) return null;
  return (
    <>
      {s.answer.lockedAt && (
        <span title={clock.format(new Date(s.answer.lockedAt))}>
          {profText.lockedAt(minutesSinceStart(startedAt, s.answer.lockedAt))} ·{" "}
        </span>
      )}
      <span className={s.overLimit ? "font-semibold text-red-700" : undefined}>
        {profText.charCount([...s.answer.body].length, s.charLimit)}
        {s.overLimit && ` · ${profText.overLimit(s.charLimit)}`}
      </span>
    </>
  );
}

/** 하이라이트가 없을 때(단서가 닫혔거나 빈 답안): 원문과 채점 기준을 나란히. */
function PlainAnswer({ sub: s, meta }: { sub: SheetSubquestion; meta: React.ReactNode }) {
  return (
    <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
      {/* md:pt-px: 기준 상자의 윗테두리(1px)만큼 내려 답안 상자와 첫 기준 카드의 윗선을 맞춘다 (signals.tsx AnswerWithSignals와 같다). */}
      <div className="flex flex-col gap-3 md:pt-px">
        <AnswerHead meta={s.answer ? meta : null} />
        <p className="min-h-24 whitespace-pre-wrap rounded-lg border border-zinc-200 bg-white p-5 text-base leading-7">
          {s.answer ? s.answer.body || <span className="text-zinc-600">{profText.emptyAnswer}</span> : <span className="text-zinc-600">{profText.noAnswer}</span>}
        </p>
      </div>
      <div className="rubric-box self-start">
        <div className="rubric-head">{profText.rubricTitle}</div>
        <ul className="flex flex-col gap-2 p-3">
          {s.rubric.map((r, i) => (
            <li key={i} className="rounded-lg border border-zinc-200 p-4">
              <div className="flex items-start justify-between gap-2 font-semibold">
                <span>{r.name}</span>
                <span className="points-badge">{profText.points(r.points)}</span>
              </div>
              {r.description && <p className="mt-1 leading-6 text-zinc-600">{r.description}</p>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * 응시 요약 (3-A, 접어 둔다): 제목 줄 한 줄(응시 시간 · 창 벗어남 합계 · 확인 답 일치), 펼치면 소문항별 표. 소문항을 누르면 그 답안으로 간다.
 * 숫자는 0도 같은 잉크·굵기로 적고, 셀 수 없을 때만 '—' (옮긴 문장은 하이라이트가 있어야 센다). 점수는 오른쪽 점수 칸에만.
 */
function SummaryCard({
  startedAt,
  submitted,
  spans,
  rounds,
  tally,
  rows,
}: {
  startedAt: string | null;
  submitted: { at: string; bySystem: boolean } | null;
  spans: AwaySpan[];
  rounds: SheetRounds | null;
  tally: VerdictTally | null;
  rows: { subquestionId: number; label: string; summary: SubSummary | null; highlights: string }[];
}) {
  const minutes = startedAt && submitted ? Math.max(0, Math.round((Date.parse(submitted.at) - Date.parse(startedAt)) / 60_000)) : null;
  return (
    <details className="group card py-3 text-sm">
      <summary className="flex cursor-pointer list-none flex-wrap [&::-webkit-details-marker]:hidden items-center gap-x-3 gap-y-1 text-zinc-700 tabular-nums">
        <span aria-hidden className="text-zinc-500 transition-transform group-open:rotate-90">▸</span>
        <h2 className="text-sm font-semibold text-ink">{profText.summaryTitle}</h2>
        {startedAt && (
          <span>
            {profText.summaryTime(hm.format(new Date(startedAt)), submitted ? hm.format(new Date(submitted.at)) : null, minutes)}
            {submitted?.bySystem && ` · ${profText.summaryTimeUp}`}
          </span>
        )}
        <span aria-hidden>·</span>
        <span>{profText.summaryAway(spans.length, awayMs(spans))}</span>
        <span aria-hidden>·</span>
        <span className="flex flex-wrap items-center gap-1">
          <span className="text-xs font-semibold text-zinc-600">{profText.verdictTitle}</span>
          {rounds ? (
            rounds.verdict ? (
              <VerdictBadge verdict={rounds.verdict.verdict} />
            ) : (
              <span className="text-zinc-600">{profText.rosterRoundsUnjudged}</span>
            )
          ) : tally ? (
            <VerdictTallyBadges tally={tally} />
          ) : (
            <span className="text-zinc-600">—</span>
          )}
        </span>
      </summary>
      <div className="table-wrap mt-3">
        <table className="table [&_td]:px-3 [&_th]:px-3">
          <thead>
            <tr>
              <th>{profText.summaryCols.sub}</th>
              <th>{profText.summaryCols.ai}</th>
              <th>{profText.summaryCols.copied}</th>
              <th>{profText.summaryCols.paste}</th>
              <th>{profText.summaryCols.away}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.subquestionId}>
                <td className="whitespace-nowrap">
                  <a href={`#sq-${r.subquestionId}`} className="link">
                    {r.label}
                  </a>
                </td>
                <td>{r.summary ? profText.summaryAi(r.summary.ai) : "—"}</td>
                <td>{r.summary && r.highlights === "made" ? profText.summaryCopied(r.summary.copied, r.summary.copiedHuman) : "—"}</td>
                <td>{r.summary ? r.summary.pastes : "—"}</td>
                <td>{r.summary ? r.summary.away : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** 예전 응시에 확인 질문이 하나라도 있었는지 (없으면 요약에 '—'). */
const hasTally = (t: VerdictTally) => t.match + t.partial + t.mismatch + t.no_answer + t.unjudged > 0;

/** 회차 응시의 판정이 안 맞음이면 "확인 답이 안 맞음" 옆에 그 판정을 한 줄로 알린다. */
function directAskHints(r: SheetRounds | null) {
  const v = r?.verdict;
  if (v?.verdict !== "mismatch") return {};
  return { followup_mismatch: profText.directAskRoundsHint(profText.verdictNames[v.verdict], v.mismatchRounds) };
}

/**
 * 회차 응시의 확인 질문 (시험 전체 3회, 접어 둔다, 3-C 대화형). 제목 줄에 판정 배지. 답안의 "확인 질문 전체 보기"가 펼치고 건너뛴다(signals.tsx). 회차마다 인용한 답안 문장(끝에 그 소문항 고리) → 질문 → 학생 답 상자.
 * 판정은 목록 끝에 한 번 (배지 + 이유 한 줄 + 어긋난 회차). 어긋난 회차가 인용한 문장은 답안에서도 물결 밑줄로 보인다.
 */
function FollowupRounds({ rounds: { rounds, verdict }, subLabel }: { rounds: SheetRounds; subLabel: Map<number, string> }) {
  // 물결 밑줄·"확인 답과 어긋남"은 안 맞음 판정의 회차에만 (signals-core.roundMismatchSentences와 같다). 일부 맞음은 회차 번호만 적는다.
  const mismatched = new Set(verdict?.verdict === "mismatch" ? verdict.mismatchRounds : []);
  const goTo = (id: number) => (
    <a href={`#sq-${id}`} className="link text-xs whitespace-nowrap">
      {subLabel.get(id) ?? profText.followupRoundsGoTo}
    </a>
  );
  return (
    <details id="followup-rounds" className="group card py-3 text-sm">
      <summary className="flex cursor-pointer list-none flex-wrap [&::-webkit-details-marker]:hidden items-center gap-2">
        <span aria-hidden className="text-zinc-500 transition-transform group-open:rotate-90">▸</span>
        <h2 className="text-sm font-semibold text-ink">{profText.followupRoundsTitle}</h2>
        {verdict ? <VerdictBadge verdict={verdict.verdict} /> : <span className="text-zinc-600">{profText.rosterRoundsUnjudged}</span>}
      </summary>
      <ol className="mt-4 flex flex-col gap-4">
        {rounds.map((r) => (
          <li key={r.round} className="flex flex-col gap-3 border-t border-zinc-200 pt-4 first:border-t-0 first:pt-0">
            <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              <span className="tabular-nums">{profText.followupRoundLabel(r.round)}</span>
              <span className="text-xs font-normal text-zinc-600">{profText.followupKinds[r.kind]}</span>
              {mismatched.has(r.round) && <span className="badge verdict-mismatch">{profText.hlLegendMismatch}</span>}
            </h4>
            {r.quoted ? (
              <blockquote className="flex max-w-[40rem] flex-col gap-1 border-l-2 border-zinc-300 pl-3">
                <span className="text-xs font-semibold text-zinc-600">{profText.followupQuoted}</span>
                <span className="text-[0.9375rem] leading-7 text-zinc-800">
                  <span className={mismatched.has(r.round) ? "underline decoration-red-600 decoration-wavy underline-offset-4" : undefined}>{r.quoted}</span> {goTo(r.subquestionId)}
                </span>
              </blockquote>
            ) : (
              <p className="text-xs text-zinc-600">
                {profText.followupRoundCommon} · {goTo(r.subquestionId)}
              </p>
            )}
            <div className="flex max-w-[40rem] flex-col gap-1">
              <span className="text-xs font-semibold text-zinc-600">{profText.followupTitle}</span>
              <p className="text-[0.9375rem] leading-7 font-medium text-ink">{r.question}</p>
            </div>
            <div className="flex max-w-[40rem] flex-col gap-1 rounded-md bg-zinc-50 p-3">
              <span className="text-xs font-semibold text-zinc-600">{profText.followupAnswer}</span>
              <p className="text-[0.9375rem] leading-7 whitespace-pre-wrap text-zinc-800">{r.answer || <span className="text-zinc-600">{profText.noFollowupAnswer}</span>}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-col gap-1 border-t border-zinc-200 pt-4">
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-zinc-600">{profText.verdictTitle}</span>
          {verdict ? <VerdictBadge verdict={verdict.verdict} /> : <span className="text-zinc-600">{profText.followupRoundsVerdictPending}</span>}
          {verdict && verdict.mismatchRounds.length > 0 && <span className="text-zinc-700">{profText.followupRoundsMismatch(verdict.verdict, verdict.mismatchRounds)}</span>}
        </p>
        {verdict && <p className="text-zinc-800">{verdict.reason}</p>}
      </div>
    </details>
  );
}

const OUTCOME_BADGE: Record<string, string> = {
  answered: "badge",
  refused: "badge border-amber-200 bg-amber-50 text-amber-800",
  failed: "badge border-red-200 bg-red-50 text-red-700",
};

/** 시험 AI 대화 (3-C, 접어 둔다): 학생 질문(이름표 '학생 · 시작 후 12분') → AI 답 상자. 판별 이유·근거 위치는 작게 접는다. */
function AiDialogue({ turns, startedAt, materials }: { turns: SheetClues["aiTurns"]; startedAt: string | null; materials: CitedMaterial[] }) {
  if (turns.length === 0) return <p className="text-sm text-zinc-600">{profText.noAiTurns}</p>;
  const count = (o: string) => turns.filter((t) => t.outcome === o).length;
  return (
    <details className="rounded-md border border-zinc-200 px-4 py-2 text-sm">
      <summary className="cursor-pointer font-medium text-zinc-700 tabular-nums">
        {profText.aiTurnsSummary({ total: turns.length, answered: count("answered"), refused: count("refused"), failed: count("failed") })}
      </summary>
      <ol className="mt-3 flex flex-col gap-4 pb-2">
        {turns.map((t, i) => {
          const cited = t.citedPages.length > 0 ? citedLabel(t.citedPages, materials, { aiPage: profText.profPage, aiSection: profText.profSection, aiCited: profText.profCited }) : null;
          return (
            <li key={i} className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-zinc-600 tabular-nums" title={clock.format(new Date(t.createdAt))}>
                  {profText.aiStudentAt(minutesSinceStart(startedAt, t.createdAt))}
                </span>
                <p className="max-w-[40rem] text-[0.9375rem] leading-7 whitespace-pre-wrap text-ink">{t.question}</p>
              </div>
              <div className={`flex max-w-[40rem] flex-col gap-1 rounded-md border p-3 ${t.outcome === "refused" ? "border-amber-200 bg-amber-50" : "border-zinc-200 bg-white"}`}>
                <span className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-600">
                  {profText.aiReplyLabel}
                  <span className={OUTCOME_BADGE[t.outcome] ?? "badge"}>{profText.aiOutcome[t.outcome] ?? t.outcome}</span>
                  {t.reported && <span className="badge">{profText.aiReported}</span>}
                </span>
                {t.reply && <p className="text-[0.9375rem] leading-7 whitespace-pre-wrap text-zinc-700">{t.reply}</p>}
                {(t.reason || cited) && (
                  <details className="text-xs text-zinc-600">
                    <summary className="cursor-pointer">{profText.aiDetails}</summary>
                    <div className="mt-1 flex flex-col gap-1">
                      {t.reason && (
                        <p>
                          {profText.aiReason}: {t.reason}
                        </p>
                      )}
                      {cited && <p>{cited}</p>}
                    </div>
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/** 예전 응시(11.25 전)의 칸마다 1개 확인 질문. 회차 응시는 맨 위 "확인 질문 (시험 전체)"에 모은다. */
function LegacyFollowup({ clues }: { clues: SheetClues }) {
  const { followup, signals } = clues;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-zinc-200 px-4 py-3 text-sm">
      <span className="text-xs font-semibold text-zinc-600">{profText.followupTitle}</span>
      {followup && (
        <div className="flex max-w-[40rem] flex-col gap-2">
          {followup.quoted && (
            <blockquote className="flex flex-col gap-1 border-l-2 border-zinc-300 pl-3">
              <span className="text-xs font-semibold text-zinc-600">{profText.followupQuoted}</span>
              <span className="text-zinc-700">{followup.quoted}</span>
            </blockquote>
          )}
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-zinc-600">{profText.followupKinds[followup.kind]}</span>
            <p className="text-[0.9375rem] leading-7">{followup.question}</p>
          </div>
          <div className="flex flex-col gap-1 rounded-md bg-zinc-50 p-3">
            <span className="text-xs font-semibold text-zinc-600">{profText.followupAnswer}</span>
            <p className="whitespace-pre-wrap">{followup.answer || <span className="text-zinc-600">{profText.noFollowupAnswer}</span>}</p>
          </div>
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-zinc-600">{profText.verdictTitle}</span>
            {signals.verdict ? (
              <>
                <VerdictBadge verdict={signals.verdict.verdict} />
                <span className="text-zinc-700">{signals.verdict.reason}</span>
              </>
            ) : (
              <span className="text-zinc-600">{profText.verdictNone}</span>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

/** 작성 과정 (3-D, 접어 둔다): 시간순 목록. 왼쪽 '시작 후 n분'(title에 시계 시각), 오른쪽 일. 붙인 글은 인용 모양으로. */
function ProcessLog({ items, startedAt, pastes, away }: { items: TimelineItem[]; startedAt: string | null; pastes: number; away: number }) {
  const min = (at: string) => minutesSinceStart(startedAt, at);
  const range = (from: string, to: string | null) => ({
    text: profText.processMinutes(min(from), to ? min(to) : null),
    title: to ? `${clock.format(new Date(from))} ~ ${clock.format(new Date(to))}` : clock.format(new Date(from)),
  });
  return (
    <details className="rounded-md border border-zinc-200 px-4 py-2 text-sm">
      <summary className="cursor-pointer font-medium text-zinc-700 tabular-nums">{profText.processTitle(pastes, away)}</summary>
      <div className="mt-3 flex flex-col gap-2 pb-2">
        {items.length === 0 ? (
          <p className="text-zinc-600">{profText.processEmpty}</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {items.map((it, i) => {
              const t = it.kind === "write" || it.kind === "away" ? range(it.from, it.to) : range(it.at, null);
              return (
                <li key={i} className="flex gap-3">
                  <span className="w-20 shrink-0 text-xs leading-5 text-zinc-600 tabular-nums" title={t.title}>
                    {t.text}
                  </span>
                  <div className="flex min-w-0 flex-col gap-1 text-zinc-800">
                    <span>
                      {it.kind === "opened" && profText.processOpened}
                      {it.kind === "write" && profText.processWrite(it.delta)}
                      {it.kind === "paste" && profText.processPaste}
                      {it.kind === "ai" && profText.processAi(it.outcome)}
                      {it.kind === "away" && profText.processAway(it.to !== null)}
                      {it.kind === "submitted" && profText.processSubmitted}
                    </span>
                    {it.kind === "paste" && it.preview && (
                      <blockquote className="max-w-[40rem] border-l-2 border-zinc-300 pl-3 whitespace-pre-wrap text-zinc-700">
                        {it.preview}
                        {it.more && profText.processPasteMore}
                      </blockquote>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </details>
  );
}
