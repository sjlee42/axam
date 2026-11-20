import Link from "next/link";
import { Suspense } from "react";

import { citedLabel } from "@/app/exam/cited";
import { nextPhase } from "@/lib/professor/confidence-core";
import { directAskReasons } from "@/lib/professor/direct-ask-core";
import { canGrade } from "@/lib/professor/grading-core";
import { getAnswerSheet, type SheetClues } from "@/lib/professor/read";
import { segmentAnswer } from "@/lib/professor/signals-core";

import { NotFound, professorOrProblem } from "../../../../parts";
import { profText } from "../../../../text";
import { ConfidencePanel } from "./confidence-panel";
import { ExcludeHighlights } from "./exclude-highlights";
import { GradingSession, ScoreForm } from "./score-form";
import { AnswerWithSignals, DirectAskPanel } from "./signals";
import { SentencePairs, TranslateAttemptButton } from "./translation";

/** [번역 만들기]가 답안 칸마다 번역을 기다린다 (Claude 30초, 실패하면 한 번 더). */
export const maxDuration = 120;

// S5 답안지 (C-5): 문항·채점 기준, 제출한 원문, 점수 넣기, 확신 전·후와 단서. 외국어 응시는 원문 옆에 AI 번역을 문장마다 보인다 (C-5-5).
// 확인 답 일치(C-5-4)와 하이라이트 3종·근거(C-5-6)는 signals-core가 계산하고 단서와 같이 연다. 직접 물어볼 학생도 여기서 체크한다.
// 단서(AI 대화·확인 질문과 답변·확인 답 일치·하이라이트)는 채점할 수 있는 답안지에서 "전" 확신을 적은 뒤에만 서버가 보낸다 (confidence-core).
// AI가 점수를 제안하거나 미리 채우지 않는다 (FRD 9절).
// 그 시험의 하이라이트가 다 준비되기 전에는 원문만 읽기로 보이고 채점 기록·확신·점수 칸을 열지 않는다 (grading-core, 보안 점검 중요 7).
export default function AnswerSheetPage({ params, searchParams }: PageProps<"/prof/exams/[examId]/attempts/[attemptId]">) {
  return (
    <main className="flex flex-1 flex-col bg-zinc-50">
      <Suspense fallback={<p className="p-8 text-zinc-500">…</p>}>
        <Sheet params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Sheet({
  params,
  searchParams,
}: {
  params: Promise<{ examId: string; attemptId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const p = await params;
  const sheet = await getAnswerSheet(professor, Number(p.examId), Number(p.attemptId));
  if (!sheet) return <NotFound />;
  const { exam, attempt, highlightsGate, questions, confidence, clues, translation, verdictTally, directAsks, materials } = sheet;
  const gradable = canGrade(exam.status, attempt.status);
  const notReady = gradable && highlightsGate.pending > 0;
  const grading = gradable && !notReady;
  const phase = notReady ? null : nextPhase(exam.status, attempt.status, confidence);
  const retranslate = attempt.status === "completed" ? { examId: exam.id, attemptId: attempt.attemptId } : undefined;

  // 아직 나눌 수 있으면 답안지를 열기 전에 고르게 한다 (열면 채점 기록이 생겨 이 시험은 더 나눌 수 없다, highlights-core).
  // 나눠 채점 비교는 시범의 측정이라 막지 않고 고르게 한다.
  if (grading && sheet.splitOpen && (await searchParams).nosplit !== "1") {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-16">
        <h1 className="text-xl font-semibold">{profText.splitGateTitle}</h1>
        <p className="text-sm text-zinc-600">{profText.splitGateNote}</p>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href={`/prof/exams/${exam.id}`} className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700">
            {profText.splitGateGo}
          </Link>
          <Link href={`/prof/exams/${exam.id}/attempts/${attempt.attemptId}?nosplit=1`} className="rounded-md border border-zinc-300 bg-white px-4 py-2 hover:bg-zinc-100">
            {profText.splitGateSkip}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-10">
      <Link href={`/prof/exams/${exam.id}`} className="text-sm text-zinc-600 hover:underline">
        {profText.backToRoster}
      </Link>
      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <h1 className="font-mono text-2xl font-semibold">{attempt.pseudonym}</h1>
        <span className="text-sm text-zinc-500">
          {exam.title} · {profText.attemptStatus[attempt.status]}
          {attempt.language && ` · ${profText.language[attempt.language]}`}
        </span>
      </header>
      {!gradable && (
        <p className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {profText.gradingLocked(profText.examStatus[exam.status], profText.attemptStatus[attempt.status])}
        </p>
      )}
      {notReady && (
        <div className="flex flex-col gap-3 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>{profText.highlightsPendingNote(highlightsGate.pending, highlightsGate.mineReady)}</p>
          {!highlightsGate.mineReady && <ExcludeHighlights attemptId={attempt.attemptId} />}
        </div>
      )}
      {attempt.highlightsExcluded && <p className="rounded-md bg-zinc-100 px-4 py-3 text-sm text-zinc-700">{profText.highlightsExcludedNote}</p>}
      {verdictTally && (
        <p className="rounded-md border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-700">
          <span className="mr-2 font-medium">{profText.verdictTitle}</span>
          {profText.verdictTally(verdictTally)}
          {verdictTally.unjudged > 0 && ` · ${profText.verdictUnjudged(verdictTally.unjudged)}`}
        </p>
      )}
      {attempt.highlightsOn === false && <p className="rounded-md bg-zinc-100 px-4 py-3 text-sm text-zinc-700">{profText.highlightsOffNote}</p>}
      {attempt.translationCheckMissed && <p className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">{profText.translationCheckMissedNote}</p>}
      {translation && translation.missing > 0 && attempt.status === "completed" && (
        <TranslateAttemptButton examId={exam.id} attemptId={attempt.attemptId} missing={translation.missing} />
      )}
      <GradingSession attemptId={attempt.attemptId} enabled={grading}>
        {phase === "before" && <ConfidencePanel attemptId={attempt.attemptId} phase={phase} confidence={confidence} />}
        {questions.map((q) => (
          <section key={q.position} className="flex flex-col gap-4">
            {questions.length > 1 && <h2 className="text-lg font-semibold">{profText.question(q.position)}</h2>}
            <details className="rounded-lg border border-zinc-200 bg-white px-5 py-3 text-sm text-zinc-700">
              <summary className="cursor-pointer font-medium">제시문</summary>
              <p className="mt-3 whitespace-pre-wrap">{q.passage}</p>
            </details>
            {q.subquestions.map((s) => (
              <article key={s.subquestionId} className="flex flex-col gap-4 rounded-lg border border-zinc-200 bg-white p-5">
                <h3 className="font-semibold">
                  {profText.subquestion(s.position)} <span className="font-normal text-zinc-700">{s.prompt}</span>
                </h3>
                <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="font-medium text-zinc-600">{profText.answerTitle}</span>
                      {s.answer && (
                        <span className={s.overLimit ? "text-red-700" : "text-zinc-500"}>
                          {profText.charCount([...s.answer.body].length, s.charLimit)}
                          {s.overLimit && ` · ${profText.overLimit(s.charLimit)}`}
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
                {clues ? (
                  <Clues clues={clues.get(s.subquestionId)} materials={materials} />
                ) : (
                  !notReady && <p className="rounded-md bg-zinc-100 px-4 py-3 text-sm text-zinc-600">{profText.cluesLocked}</p>
                )}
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
        {phase !== "before" && <ConfidencePanel attemptId={attempt.attemptId} phase={phase} confidence={confidence} />}
      </GradingSession>
      <DirectAskPanel attemptId={attempt.attemptId} reasons={directAskReasons(attempt.language)} asks={directAsks} enabled={attempt.status === "completed"} />
    </div>
  );
}

function Clues({ clues, materials }: { clues: SheetClues | undefined; materials: { materialId: number; title: string }[] }) {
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
                  <p className="text-xs text-zinc-500">{citedLabel(t.citedPages, materials, { aiPage: profText.profPage, aiCited: profText.profCited })}</p>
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
    </div>
  );
}
