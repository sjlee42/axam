import Link from "next/link";
import { Suspense } from "react";

import { attemptAllowsExtension, examAllowsExtension, formatExtension } from "@/lib/professor/extension-core";
import { getExamRoster } from "@/lib/professor/read";

import { NotFound, professorOrProblem } from "../../parts";
import { profText } from "../../text";
import { HighlightSplit } from "./highlight-split";
import { IssueCodes } from "./issue-codes";
import { TimeExtension } from "./time-extension";

/** 시간 연장 폼의 id. 행의 체크 칸이 form 속성으로 이 폼에 붙는다. */
const EXTENSION_FORM_ID = "time-extension-form";

// S5 학생 목록: 가명으로. 기본 정렬은 하지 않는다 (코드 발급 순서. 발급할 때 섞어서 넣으므로 학번 순서가 드러나지 않는다).
// 응시 코드 발급도 여기서 한다 (채점 중 전까지). 신호 개수(확인 답 일치 네 칸·거절된 질문·AI 거절 신고)와 직접 물어볼 학생 표시 (C-5 4).
// 신호는 단서라서, 채점할 수 있는 응시에서 확신 "전"을 적기 전에는 서버가 보내지 않는다 (confidence-core). AI 옮김 문장 수는 세지 않는다 (FRD 9절).
// 채점 중에는 나눠 채점 비교(하이라이트 켬·끔 나누기, 답안지를 하나도 열기 전에 한 번)와 점수 CSV.
// 시간 연장(B-8): 준비 완료·응시 중에 제출 전 응시를 골라 넣는다. 연장 합은 늘 보인다 (넣은 줄은 칸에 마우스를 올리면).
export default function RosterPage({ params }: PageProps<"/prof/exams/[examId]">) {
  return (
    <main className="flex flex-1 flex-col bg-zinc-50">
      <Suspense fallback={<p className="p-8 text-zinc-500">…</p>}>
        <Roster params={params} />
      </Suspense>
    </main>
  );
}

async function Roster({ params }: { params: Promise<{ examId: string }> }) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const examId = Number((await params).examId);
  const roster = await getExamRoster(professor, examId);
  if (!roster) return <NotFound />;
  const { exam, attempts, canSplit } = roster;
  const assigned = attempts.some((a) => a.highlightsOn !== null);
  const extendable = examAllowsExtension(exam.status) && attempts.some((a) => attemptAllowsExtension(a.status));

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-10">
      <nav className="flex gap-4 text-sm text-zinc-600">
        <Link href="/prof" className="hover:underline">
          {profText.backToExams}
        </Link>
        <Link href={`/prof/exams/${exam.id}/setup`} className="hover:underline">
          {profText.setupLink}
        </Link>
        <Link href={`/prof/exams/${exam.id}/leak-check`} className="hover:underline">
          {profText.leakCheckLink}
        </Link>
      </nav>
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-semibold">{exam.title}</h1>
        <span className="text-sm text-zinc-500">{profText.examStatus[exam.status]}</span>
      </header>
      {exam.status !== "grading" && exam.status !== "graded" && <IssueCodes examId={exam.id} examTitle={exam.title} />}
      {canSplit && <HighlightSplit examId={exam.id} />}
      {extendable && <TimeExtension examId={exam.id} formId={EXTENSION_FORM_ID} />}
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold">{profText.rosterTitle}</h2>
        {(exam.status === "grading" || exam.status === "graded") && (
          <a href={`/prof/exams/${exam.id}/scores.csv`} className="text-sm text-zinc-700 underline hover:text-zinc-900" title={profText.scoresCsvNote}>
            {profText.scoresCsv}
          </a>
        )}
      </div>
      {attempts.length === 0 ? (
        <p className="text-zinc-500">{profText.noAttempts}</p>
      ) : (
        <table className="w-full border-collapse overflow-hidden rounded-lg border border-zinc-200 bg-white text-left text-sm">
          <thead className="bg-zinc-100 text-zinc-600">
            <tr>
              {extendable && <th className="w-8 px-2 py-2" aria-label={profText.extensionTitle} />}
              <th className="px-4 py-2 font-medium">{profText.pseudonym}</th>
              <th className="px-4 py-2 font-medium">{profText.accessCode}</th>
              <th className="px-4 py-2 font-medium">{profText.attemptStatusLabel}</th>
              <th className="px-4 py-2 font-medium">{profText.languageLabel}</th>
              <th className="px-4 py-2 font-medium">{profText.extensionColumn}</th>
              <th className="px-4 py-2 font-medium">{profText.scoredLabel}</th>
              <th className="px-4 py-2 font-medium">{profText.rosterVerdictLabel}</th>
              <th className="px-4 py-2 font-medium">{profText.rosterRefusedLabel}</th>
              <th className="px-4 py-2 font-medium">{profText.rosterReportedLabel}</th>
              <th className="px-4 py-2 font-medium">{profText.rosterDirectAskLabel}</th>
              {assigned && <th className="px-4 py-2 font-medium">{profText.highlightsLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {attempts.map((a) => (
              <tr key={a.attemptId} className="border-t border-zinc-200 hover:bg-zinc-50">
                {extendable && (
                  <td className="px-2 py-2">
                    {attemptAllowsExtension(a.status) && (
                      <input type="checkbox" name="attemptId" value={a.attemptId} form={EXTENSION_FORM_ID} aria-label={profText.extensionSelectLabel(a.pseudonym)} />
                    )}
                  </td>
                )}
                <td className="px-4 py-2">
                  <Link href={`/prof/exams/${exam.id}/attempts/${a.attemptId}`} className="font-mono font-medium hover:underline">
                    {a.pseudonym}
                  </Link>
                </td>
                <td className="px-4 py-2 font-mono text-zinc-600">{a.accessCode}</td>
                <td className="px-4 py-2">{profText.attemptStatus[a.status]}</td>
                <td className="px-4 py-2">{a.language ? profText.language[a.language] : "—"}</td>
                <td
                  className="px-4 py-2 whitespace-nowrap"
                  title={a.extensions.length > 0 ? profText.extensionHistory(a.extensions.map((x) => ({ text: formatExtension(x.seconds) ?? "", reason: x.reason }))) : undefined}
                >
                  {formatExtension(a.extensionTotal) ?? "—"}
                </td>
                <td className="px-4 py-2">{a.answers > 0 ? `${a.scored} / ${a.answers}` : "—"}</td>
                {a.signals ? (
                  <>
                    <td className="px-4 py-2 text-xs">
                      {profText.verdictTally(a.signals.verdicts)}
                      {a.signals.verdicts.unjudged > 0 && <span className="text-zinc-500"> · {profText.verdictUnjudged(a.signals.verdicts.unjudged)}</span>}
                    </td>
                    <td className="px-4 py-2">{a.signals.refused}</td>
                    <td className="px-4 py-2">{a.signals.reported}</td>
                  </>
                ) : (
                  <td colSpan={3} className="px-4 py-2 text-xs text-zinc-400" title={profText.rosterSignalsLockedNote}>
                    {profText.rosterSignalsLocked}
                  </td>
                )}
                <td className="px-4 py-2 text-xs">{a.directAsks.map((r) => profText.directAskReasons[r]).join(", ") || "—"}</td>
                {assigned && <td className="px-4 py-2">{profText.highlightsValue(a.highlightsOn)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {attempts.length > 0 && (
        <p className="text-xs text-zinc-500">
          {profText.rosterSignalsNote}
          {attempts.some((a) => a.signals === null) && ` ${profText.rosterSignalsLocked}: ${profText.rosterSignalsLockedNote}`}
        </p>
      )}
    </div>
  );
}
