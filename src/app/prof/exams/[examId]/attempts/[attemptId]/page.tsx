import Link from "next/link";
import { Suspense } from "react";

import { type CitedMaterial, citedLabel } from "@/app/exam/cited";
import { PassageMarkdown } from "@/app/passage-markdown";
import { directAskReasons } from "@/lib/professor/direct-ask-core";
import { canGrade } from "@/lib/professor/grading-core";
import { getAnswerSheet } from "@/lib/professor/read/answer-sheet";
import { minutesSinceStart } from "@/lib/professor/sheet-core";
import type { SheetClues, SheetRounds } from "@/lib/professor/read/answer-sheet-clues";
import { segmentAnswer } from "@/lib/professor/signals-core";

import { NotFound, ProfBar, ProfLoading, professorOrProblem } from "../../../../parts";
import { profText } from "../../../../text";
import { VerdictBadge } from "../../../../verdict-badge";
import { ExcludeHighlights } from "./exclude-highlights";
import { GradingSession, ScoreForm } from "./score-form";
import { AnswerWithSignals, DirectAskPanel } from "./signals";
import { SentencePairs, TranslateAttemptButton } from "./translation";

/** 소문항을 낸 시계 시각 (순서대로 풀기). 화면에는 '시작 후 n분'을 적고 시계 시각은 title로만 보인다. */
const lockedTime = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** [번역 만들기]가 답안 칸마다 번역을 기다린다 (Claude 30초, 실패하면 한 번 더). */
export const maxDuration = 120;

// S5 답안지: 문항·채점 기준, 제출한 원문, 점수 넣기, 단서. 외국어 응시는 원문 옆에 AI 번역을 문장마다 보인다.
// 확인 답 일치와 하이라이트 3종·근거는 signals-core가 계산하고 단서와 같이 연다. 직접 물어볼 학생도 여기서 체크한다.
// 단서(AI 대화·확인 질문과 답변·확인 답 일치·하이라이트)는 바로 보인다. 하이라이트는 늘 켜고, 답안 칸마다 화면에서 잠깐 끌 수 있다 (signals.tsx).
// AI가 점수를 제안하거나 미리 채우지 않는다.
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
  const { exam, attempt, highlightsGate, questions, clues, translation, verdictTally, followupRounds, directAsks, materials } = sheet;
  const subLabel = new Map(
    questions.flatMap((q) =>
      q.subquestions.map((s) => [s.subquestionId, questions.length > 1 ? `${profText.question(q.position)} · ${profText.subquestion(s.position)}` : profText.subquestion(s.position)] as const),
    ),
  );
  const gradable = canGrade(exam.status, attempt.status);
  const notReady = gradable && highlightsGate.pending > 0;
  const grading = gradable && !notReady;
  const retranslate = attempt.status === "completed" ? { examId: exam.id, attemptId: attempt.attemptId } : undefined;

  return (
    <>
      <ProfBar name={professor.name} />
      <div className="page">
        <nav className="subnav">
          <Link href={`/prof/exams/${exam.id}`}>{profText.backToRoster}</Link>
        </nav>
        <header className="page-header">
          <h1 className="font-mono">{attempt.pseudonym}</h1>
          <span className="text-sm text-zinc-500">
            {exam.title} · {profText.attemptStatus[attempt.status]}
            {attempt.language && ` · ${profText.language[attempt.language]}`}
          </span>
        </header>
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
        {followupRounds && <FollowupRounds rounds={followupRounds} subLabel={subLabel} />}
        {verdictTally && !followupRounds && (
          <p className="card py-3 text-sm text-zinc-700">
            <span className="mr-2 font-medium">{profText.verdictTitle}</span>
            {profText.verdictTally(verdictTally)}
            {verdictTally.unjudged > 0 && ` · ${profText.verdictUnjudged(verdictTally.unjudged)}`}
          </p>
        )}
        {attempt.translationCheckMissed && <p className="notice notice-warn">{profText.translationCheckMissedNote}</p>}
        {translation && translation.missing > 0 && attempt.status === "completed" && (
          <TranslateAttemptButton examId={exam.id} attemptId={attempt.attemptId} missing={translation.missing} />
        )}
        <GradingSession attemptId={attempt.attemptId} enabled={grading}>
          {questions.map((q) => (
            <section key={q.position} className="flex flex-col gap-4">
              {questions.length > 1 && <h2>{profText.question(q.position)}</h2>}
              <details className="card py-3 text-sm text-zinc-700">
                <summary className="cursor-pointer font-medium">제시문</summary>
                <PassageMarkdown text={q.passage} className="mt-3" />
              </details>
              {q.subquestions.map((s) => (
                <article key={s.subquestionId} id={`sq-${s.subquestionId}`} className="flex scroll-mt-4 flex-col gap-4 card">
                  <div className="flex flex-col gap-1">
                    <h3>{profText.subquestion(s.position)}</h3>
                    <PassageMarkdown text={s.prompt} className="text-[0.9375rem] leading-7 text-zinc-700" />
                  </div>
                  <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
                    <div className="flex flex-col gap-2">
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="font-medium text-zinc-600">{profText.answerTitle}</span>
                        {/* 오른쪽은 한 덩어리: '낸 시각 · 시작 후 21분 · 194 / 300자'. 분량을 넘으면 그 부분만 빨강 */}
                        {s.answer && (
                          <span className="text-xs text-zinc-600 tabular-nums">
                            {s.answer.lockedAt && (
                              <span title={lockedTime.format(new Date(s.answer.lockedAt))}>
                                {profText.lockedAt(minutesSinceStart(attempt.startedAt, s.answer.lockedAt))} ·{" "}
                              </span>
                            )}
                            <span className={s.overLimit ? "text-red-700" : undefined}>
                              {profText.charCount([...s.answer.body].length, s.charLimit)}
                              {s.overLimit && ` · ${profText.overLimit(s.charLimit)}`}
                            </span>
                          </span>
                        )}
                      </div>
                      {s.answer && s.answer.body && clues?.get(s.subquestionId) ? (
                        <AnswerWithSignals
                          segments={segmentAnswer(s.answer.body, clues.get(s.subquestionId)!.signals.sentences)}
                          sentences={clues.get(s.subquestionId)!.signals.sentences}
                          state={clues.get(s.subquestionId)!.signals.highlights}
                          clues={clues.get(s.subquestionId)!}
                          materials={materials}
                        />
                      ) : (
                        <p className="min-h-24 whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-4 leading-relaxed">
                          {s.answer ? s.answer.body || <span className="text-zinc-400">{profText.emptyAnswer}</span> : <span className="text-zinc-400">{profText.noAnswer}</span>}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 text-sm">
                      <span className="font-medium text-zinc-600">{profText.rubricTitle}</span>
                      <ul className="flex flex-col gap-2">
                        {s.rubric.map((r, i) => (
                          <li key={i} className="rounded-md border border-zinc-200 p-3">
                            <div className="flex justify-between gap-2 font-medium">
                              <span>{r.name}</span>
                              <span className="shrink-0 text-zinc-500">{profText.points(r.points)}</span>
                            </div>
                            {r.description && <p className="mt-1 text-zinc-600">{r.description}</p>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  {s.answer && translation?.bySubquestion.get(s.subquestionId) && (
                    <SentencePairs
                      title={profText.sheetTranslationTitle}
                      sentences={translation.bySubquestion.get(s.subquestionId)!.answer}
                      marks={clues?.get(s.subquestionId)?.signals.sentences}
                      terms={translation.bySubquestion.get(s.subquestionId)!.answerTerms}
                      retranslate={retranslate}
                    />
                  )}
                  {clues && <Clues clues={clues.get(s.subquestionId)} materials={materials} roundBased={followupRounds !== null} />}
                  {clues && translation?.bySubquestion.get(s.subquestionId)?.followup?.length ? (
                    <SentencePairs
                      title={profText.sheetFollowupTranslation}
                      sentences={translation.bySubquestion.get(s.subquestionId)!.followup!}
                      terms={translation.bySubquestion.get(s.subquestionId)!.followupTerms ?? undefined}
                      retranslate={retranslate}
                    />
                  ) : null}
                  {s.answer && (
                    <ScoreForm
                      answerId={s.answer.answerId}
                      maxPoints={s.maxPoints}
                      current={s.answer.current}
                      history={s.answer.history}
                      disabled={!grading}
                    />
                  )}
                </article>
              ))}
            </section>
          ))}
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

/** 회차 응시의 판정이 안 맞음이면 "확인 답이 안 맞음" 옆에 그 판정을 한 줄로 알린다. */
function directAskHints(r: SheetRounds | null) {
  const v = r?.verdict;
  if (v?.verdict !== "mismatch") return {};
  return { followup_mismatch: profText.directAskRoundsHint(profText.verdictNames[v.verdict], v.mismatchRounds) };
}

/**
 * 회차 응시의 확인 질문 (시험 전체 3회). 회차 1·2·3을 쌓고, 판정은 끝에 한 번 (배지 + 이유 한 줄 + 어긋난 회차).
 * 인용 문장은 그 소문항(#sq-id)으로 가는 고리를 단다. 어긋난 회차가 인용한 문장은 답안에서 물결 밑줄로 보인다.
 */
function FollowupRounds({ rounds: { rounds, verdict }, subLabel }: { rounds: SheetRounds; subLabel: Map<number, string> }) {
  // 물결 밑줄·"확인 답과 어긋남"은 안 맞음 판정의 회차에만 (signals-core.roundMismatchSentences와 같다). 일부 맞음은 회차 번호만 적는다.
  const mismatched = new Set(verdict?.verdict === "mismatch" ? verdict.mismatchRounds : []);
  return (
    <section id="followup-rounds" aria-labelledby="followup-rounds-title" className="card flex scroll-mt-4 flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1">
        <h2 id="followup-rounds-title">{profText.followupRoundsTitle}</h2>
        <p className="text-zinc-600">{profText.followupRoundsNote}</p>
      </div>
      <ol className="flex flex-col gap-4">
        {rounds.map((r) => (
          <li key={r.round} className="flex flex-col gap-2 border-t border-zinc-200 pt-4 first:border-t-0 first:pt-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-zinc-600">
              <span className="tabular-nums">{profText.followupRoundLabel(r.round)}</span>
              <span aria-hidden>·</span>
              <a href={`#sq-${r.subquestionId}`} className="text-brand-700 underline underline-offset-2">
                {subLabel.get(r.subquestionId) ?? profText.followupRoundsGoTo}
              </a>
              <span aria-hidden>·</span>
              <span>{profText.followupKinds[r.kind]}</span>
              {mismatched.has(r.round) && <span className="badge verdict-mismatch">{profText.hlLegendMismatch}</span>}
            </p>
            {r.quoted ? (
              <blockquote className="flex flex-col gap-1 border-l-2 border-zinc-300 pl-3">
                <span className="text-xs font-semibold text-zinc-600">{profText.followupQuoted}</span>
                <span className={`text-zinc-800 ${mismatched.has(r.round) ? "underline decoration-wavy decoration-red-600 underline-offset-4" : ""}`}>{r.quoted}</span>
              </blockquote>
            ) : (
              <p className="text-xs text-zinc-600">{profText.followupRoundCommon}</p>
            )}
            <p className="text-[0.9375rem] leading-7 font-medium text-ink">{r.question}</p>
            <div className="flex flex-col gap-1 rounded bg-zinc-50 p-3">
              <span className="text-xs font-semibold text-zinc-600">{profText.followupAnswer}</span>
              <p className="whitespace-pre-wrap text-zinc-800">{r.answer || <span className="text-zinc-600">{profText.noFollowupAnswer}</span>}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-1 border-t border-zinc-200 pt-4">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-zinc-700">{profText.verdictTitle}</span>
          {verdict ? <VerdictBadge verdict={verdict.verdict} /> : <span className="text-zinc-600">{profText.followupRoundsVerdictPending}</span>}
          {verdict && verdict.mismatchRounds.length > 0 && (
            <span className="text-zinc-700">{profText.followupRoundsMismatch(verdict.verdict, verdict.mismatchRounds)}</span>
          )}
        </p>
        {verdict && <p className="text-zinc-800">{verdict.reason}</p>}
        <p className="text-xs text-zinc-600">{profText.verdictNote}</p>
      </div>
    </section>
  );
}

function Clues({ clues, materials, roundBased }: { clues: SheetClues | undefined; materials: CitedMaterial[]; roundBased: boolean }) {
  if (!clues) return null;
  const { aiTurns, followup, signals } = clues;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <details className="rounded-md border border-zinc-200 px-4 py-2">
        <summary className="cursor-pointer font-medium text-zinc-700">{profText.aiTurnsTitle(aiTurns.length)}</summary>
        {aiTurns.length === 0 ? (
          <p className="mt-2 text-zinc-500">{profText.noAiTurns}</p>
        ) : (
          <ol className="mt-2 flex flex-col gap-3">
            {aiTurns.map((t, i) => (
              <li key={i} className="flex flex-col gap-1 border-t border-zinc-100 pt-2 first:border-t-0 first:pt-0">
                <p>
                  <span className="mr-2 font-mono text-xs text-zinc-400">{i + 1}</span>
                  <span className="whitespace-pre-wrap">{t.question}</span>
                </p>
                <p className={t.outcome === "refused" ? "text-amber-800" : t.outcome === "failed" ? "text-red-700" : "text-zinc-500"}>
                  {profText.aiOutcome[t.outcome] ?? t.outcome}
                  {t.reported && ` · ${profText.aiReported}`}
                </p>
                {t.reply && <p className="whitespace-pre-wrap rounded bg-zinc-50 p-2 text-zinc-700">{t.reply}</p>}
                {t.citedPages.length > 0 && (
                  <p className="text-xs text-zinc-500">{citedLabel(t.citedPages, materials, { aiPage: profText.profPage, aiSection: profText.profSection, aiCited: profText.profCited })}</p>
                )}
                {t.reason && (
                  <p className="text-xs text-zinc-500">
                    {profText.aiReason}: {t.reason}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </details>
      {/* 회차 응시는 확인 질문을 맨 위 "확인 질문 (시험 전체)"에 모아 보인다. 여기는 예전 응시(칸마다 1개)만. */}
      {!roundBased && (
      <div className="rounded-md border border-zinc-200 px-4 py-3">
        <p className="mb-2 font-medium text-zinc-700">{profText.followupTitle}</p>
        {!followup ? (
          <p className="text-zinc-500">{profText.noFollowup}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {followup.quoted && (
              <p className="border-l-2 border-zinc-300 pl-3 text-zinc-600">
                <span className="mr-2 text-xs text-zinc-400">{profText.followupQuoted}</span>
                {followup.quoted}
              </p>
            )}
            <p>
              <span className="mr-2 text-xs text-zinc-400">{profText.followupKinds[followup.kind]}</span>
              {followup.question}
            </p>
            <p className="whitespace-pre-wrap rounded bg-zinc-50 p-2">
              <span className="mr-2 text-xs text-zinc-400">{profText.followupAnswer}</span>
              {followup.answer || <span className="text-zinc-400">{profText.noFollowupAnswer}</span>}
            </p>
            <p className="text-zinc-700">
              <span className="mr-2 text-xs text-zinc-400">{profText.verdictTitle}</span>
              {signals.verdict ? `${profText.verdictNames[signals.verdict.verdict]} · ${signals.verdict.reason}` : profText.verdictNone}
            </p>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
