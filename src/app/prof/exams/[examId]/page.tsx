import Link from "next/link";
import { Suspense } from "react";

import { attemptAllowsExtension, examAllowsExtension, formatExtension } from "@/lib/professor/extension-core";
import { getExamRoster } from "@/lib/professor/read/exams";
import { examCodeEditable } from "@/lib/professor/setup-core";

import { attemptHasRecords } from "@/lib/professor/exam-delete-core";

import { DeleteExamButton } from "../../delete-exam-button";
import { NotFound, ProfBar, ProfLoading, professorOrProblem } from "../../parts";
import { profText } from "../../text";
import { HighlightSplit } from "./highlight-split";
import { ExamCode } from "./exam-code";
import { TimeExtension } from "./time-extension";

/** 시간 연장 폼의 id. 행의 체크 칸이 form 속성으로 이 폼에 붙는다. */
const EXTENSION_FORM_ID = "time-extension-form";

// S5 학생 목록: 가명으로. 신호로 정렬하지 않는다 (가명 순. 들어온 순서로 누구인지 짐작되지 않게, read/exams.ts).
// 학생은 학번·이름·시험ID로 들어온다. 시험ID는 여기서 보이고, 작성 중·점검 중에는 바꿀 수 있다. 신호 개수(확인 답 일치 네 칸·거절된 질문·AI 거절 신고)와 직접 물어볼 학생 표시.
// 신호는 단서라서, 채점할 수 있는 응시에서 확신 "전"을 적기 전에는 서버가 보내지 않는다 (confidence-core). AI 옮김 문장 수는 세지 않는다 (FRD 9절).
// 채점 중에는 나눠 채점 비교(하이라이트 켬·끔 나누기, 답안지를 하나도 열기 전에 한 번)와 점수 CSV.
// 시간 연장: 준비 완료·응시 중에 제출 전 응시를 골라 넣는다. 연장 합은 늘 보인다 (넣은 줄은 칸에 마우스를 올리면).
export default function RosterPage({ params }: PageProps<"/prof/exams/[examId]">) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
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
  if (!roster) return <NotFound name={professor.name} />;
  const { exam, attempts, canSplit } = roster;
  const assigned = attempts.some((a) => a.highlightsOn !== null);
  const extendable = examAllowsExtension(exam.status) && attempts.some((a) => attemptAllowsExtension(a.status));

  return (
    <>
      <ProfBar name={professor.name} />
      <div className="page">
        <nav className="subnav">
          <Link href="/prof">{profText.backToExams}</Link>
          <Link href={`/prof/exams/${exam.id}/setup`}>{profText.setupLink}</Link>
          <Link href={`/prof/exams/${exam.id}/leak-check`}>{profText.leakCheckLink}</Link>
        </nav>
        <header className="page-header">
          <h1>{exam.title}</h1>
          <div className="flex items-center gap-2">
            <span className="badge">{profText.examStatus[exam.status]}</span>
            <DeleteExamButton examId={exam.id} title={exam.title} locked={attempts.some((a) => attemptHasRecords(a.status))} after="list" />
          </div>
        </header>
        <ExamCode examId={exam.id} examCode={exam.examCode} editable={examCodeEditable(exam.status)} />
        {canSplit && <HighlightSplit examId={exam.id} />}
        {extendable && <TimeExtension examId={exam.id} formId={EXTENSION_FORM_ID} />}
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2>{profText.rosterTitle}</h2>
          {(exam.status === "grading" || exam.status === "graded") && (
            <a href={`/prof/exams/${exam.id}/scores.csv`} className="btn btn-secondary btn-sm" title={profText.scoresCsvNote}>
              {profText.scoresCsv}
            </a>
          )}
        </div>
        {attempts.length === 0 ? (
          <p className="card text-zinc-500">{profText.noAttempts}</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {extendable && <th className="w-8" aria-label={profText.extensionTitle} />}
                  <th>{profText.pseudonym}</th>
                  <th>{profText.attemptStatusLabel}</th>
                  <th>{profText.languageLabel}</th>
                  <th>{profText.extensionColumn}</th>
                  <th>{profText.scoredLabel}</th>
                  <th>{profText.rosterVerdictLabel}</th>
                  <th>{profText.rosterRefusedLabel}</th>
                  <th>{profText.rosterReportedLabel}</th>
                  <th>{profText.rosterDirectAskLabel}</th>
                  {assigned && <th>{profText.highlightsLabel}</th>}
                </tr>
              </thead>
              <tbody>
                {attempts.map((a) => (
                  <tr key={a.attemptId} className="hover:bg-zinc-50">
                    {extendable && (
                      <td>
                        {attemptAllowsExtension(a.status) && (
                          <input type="checkbox" name="attemptId" value={a.attemptId} form={EXTENSION_FORM_ID} aria-label={profText.extensionSelectLabel(a.pseudonym)} />
                        )}
                      </td>
                    )}
                    <td>
                      <Link href={`/prof/exams/${exam.id}/attempts/${a.attemptId}`} className="link font-mono font-medium">
                        {a.pseudonym}
                      </Link>
                    </td>
                    <td>{profText.attemptStatus[a.status]}</td>
                    <td>{a.language ? profText.language[a.language] : "—"}</td>
                    <td
                      className="whitespace-nowrap"
                      title={a.extensions.length > 0 ? profText.extensionHistory(a.extensions.map((x) => ({ text: formatExtension(x.seconds) ?? "", reason: x.reason }))) : undefined}
                    >
                      {formatExtension(a.extensionTotal) ?? "—"}
                    </td>
                    <td>{a.answers > 0 ? `${a.scored} / ${a.answers}` : "—"}</td>
                    {a.signals ? (
                      <>
                        <td className="text-xs">
                          {profText.verdictTally(a.signals.verdicts)}
                          {a.signals.verdicts.unjudged > 0 && <span className="text-zinc-500"> · {profText.verdictUnjudged(a.signals.verdicts.unjudged)}</span>}
                        </td>
                        <td>{a.signals.refused}</td>
                        <td>{a.signals.reported}</td>
                      </>
                    ) : (
                      <td colSpan={3} className="text-xs text-zinc-400" title={profText.rosterSignalsLockedNote}>
                        {profText.rosterSignalsLocked}
                      </td>
                    )}
                    <td className="text-xs">{a.directAsks.map((r) => profText.directAskReasons[r]).join(", ") || "—"}</td>
                    {assigned && <td>{profText.highlightsValue(a.highlightsOn)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {attempts.length > 0 && (
          <p className="text-xs text-zinc-500">
            {profText.rosterSignalsNote}
            {attempts.some((a) => a.signals === null) && ` ${profText.rosterSignalsLocked}: ${profText.rosterSignalsLockedNote}`}
          </p>
        )}
      </div>
    </>
  );
}
