import Link from "next/link";
import { Suspense } from "react";

import { canGrade } from "@/lib/professor/grading-core";
import { getAnswerSheet } from "@/lib/professor/read";

import { NotFound, professorOrProblem } from "../../../../parts";
import { profText } from "../../../../text";
import { GradingSession, ScoreForm } from "./score-form";

// S5 답안지 (C-5 1): 문항·채점 기준, 제출한 원문, 점수 넣기. 하이라이트·확인 답 일치·번역은 C-5 뒤 항목에서 더한다.
// AI가 점수를 제안하거나 미리 채우지 않는다 (FRD 9절).
export default function AnswerSheetPage({ params }: PageProps<"/prof/exams/[examId]/attempts/[attemptId]">) {
  return (
    <main className="flex flex-1 flex-col bg-zinc-50">
      <Suspense fallback={<p className="p-8 text-zinc-500">…</p>}>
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
  if (!sheet) return <NotFound />;
  const { exam, attempt, questions } = sheet;
  const gradable = canGrade(exam.status, attempt.status);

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
      <GradingSession attemptId={attempt.attemptId} enabled={gradable}>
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
                    <p className="min-h-24 whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-4 leading-relaxed">
                      {s.answer ? s.answer.body || <span className="text-zinc-400">{profText.emptyAnswer}</span> : <span className="text-zinc-400">{profText.noAnswer}</span>}
                    </p>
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
                {s.answer && (
                  <ScoreForm
                    answerId={s.answer.answerId}
                    maxPoints={s.maxPoints}
                    current={s.answer.current}
                    history={s.answer.history}
                    disabled={!gradable}
                  />
                )}
              </article>
            ))}
          </section>
        ))}
      </GradingSession>
    </div>
  );
}
