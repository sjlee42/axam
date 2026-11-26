import Link from "next/link";
import { Suspense } from "react";

import type { ExamStatus } from "@/lib/db-enums";
import { attemptAllowsExtension, examAllowsExtension, formatExtension } from "@/lib/professor/extension-core";
import { stepParamOf, STUDENTS_ANCHOR, viewingStep, type SearchParams } from "@/lib/professor/exam-steps-core";
import { AFTER_EXAM_STATUSES } from "@/lib/professor/after-exam-run-core";
import { getExamRoster } from "@/lib/professor/read/exams";
import { UNFINISHED } from "@/lib/professor/status-core";
import { examCodeEditable, examCodeShown } from "@/lib/professor/setup-core";
import { firstUnscored, needsScore } from "@/lib/professor/sheet-core";

import { attemptHasRecords } from "@/lib/professor/exam-delete-core";

import { DeleteExamButton } from "../../delete-exam-button";
import { ExamHeader } from "../../exam-header";
import { SimpleOutline, type OutlineItem } from "../../outline";
import { NotFound, ProfBar, ProfLoading, professorOrProblem } from "../../parts";
import { profText } from "../../text";
import { VerdictBadge, VerdictTallyBadges } from "../../verdict-badge";
import { AfterExam } from "./after-exam";
import { ExamCode } from "./exam-code";
import { SETUP_ANCHORS } from "./setup/setup-anchors";
import { StatusPanel } from "./setup/status-panel";
import { TimeExtension } from "./time-extension";

/** 시간 연장 폼의 id. 행의 체크 칸이 form 속성으로 이 폼에 붙는다. */
const EXTENSION_FORM_ID = "time-extension-form";

// S5 학생 목록: 가명으로. 신호로 정렬하지 않는다 (가명 순. 들어온 순서로 누구인지 짐작되지 않게, read/exams.ts).
// 학생은 학번·이름·시험ID로 들어온다. 시험ID는 여기서 보이고(채점 중·채점 완료에는 숨긴다), 작성 중·점검 중에는 바꿀 수 있다. 신호 개수(확인 답 일치 네 칸·거절된 질문·AI 거절 신고)와 직접 물어볼 학생 표시.
// 신호는 점수에 반영하지 않는다. AI 옮김 문장 수는 세지 않는다.
// 응시 중·채점 중에는 [하이라이트 만들기](끝난 응시의 하이라이트·확인 답 일치), 채점 중에는 점수 CSV와 [다음 미채점 학생 채점하기](하이라이트가 다 준비된 뒤). 하이라이트는 늘 켠다 (답안지에서 교수가 잠깐 끌 수 있다).
// 시간 연장: 준비 완료·응시 중에 제출 전 응시를 골라 넣는다. 연장 합은 늘 보인다 (넣은 줄은 칸에 마우스를 올리면).
/** [하이라이트 만들기]의 서버 액션 시간: 응시 3개씩 동시에, 응시 하나에 AI 호출(칸마다 분류·확인 답 판정)이 각각 최대 30초에 두 번까지. */
export const maxDuration = 300;

export default function RosterPage({ params, searchParams }: PageProps<"/prof/exams/[examId]">) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
        <Roster params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/** 이 화면의 칸 id (목차가 건너뛴다). 학생 목록 칸(STUDENTS_ANCHOR)은 단계 줄의 응시 중·채점이 바로 가는 곳이다. */
const ROSTER_ANCHORS = { code: "exam-code", extension: "exam-extension" } as const;


/** 목차: 시험 상태 · 학생 목록 · (시험ID) · (시간 연장). 화면에 있는 칸만. */
function outlineItems({ extendable, codeShown }: { extendable: boolean; codeShown: boolean }): OutlineItem[] {
  return [
    { id: SETUP_ANCHORS.status, label: profText.statusTitle },
    { id: STUDENTS_ANCHOR, label: profText.rosterTitle },
    ...(codeShown ? [{ id: ROSTER_ANCHORS.code, label: profText.examCodeLabel }] : []),
    ...(extendable ? [{ id: ROSTER_ANCHORS.extension, label: profText.extensionTitle }] : []),
  ];
}

async function Roster({ params, searchParams }: { params: Promise<{ examId: string }>; searchParams: Promise<SearchParams> }) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const examId = Number((await params).examId);
  const roster = await getExamRoster(professor, examId);
  if (!roster) return <NotFound name={professor.name} />;
  const { exam, attempts, afterExamPending, highlightsPending } = roster;
  const extendable = examAllowsExtension(exam.status) && attempts.some((a) => attemptAllowsExtension(a.status));
  const viewing = viewingStep("roster", exam.status, stepParamOf(await searchParams));
  const unfinished = attempts.filter((a) => UNFINISHED.includes(a.status)).length;
  const unscored = attempts.filter(needsScore).length;
  const codeShown = examCodeShown(exam.status);

  return (
    <>
      <ProfBar name={professor.name} />
      <ExamHeader
        examId={exam.id}
        title={exam.title}
        status={exam.status}
        viewing={viewing}
        actions={<DeleteExamButton examId={exam.id} title={exam.title} locked={attempts.some((a) => attemptHasRecords(a.status))} after="list" />}
      />
      <div className="page">
        <div className="grid items-start gap-8 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
          <SimpleOutline items={outlineItems({ extendable, codeShown })} />
          <div className="flex min-w-0 flex-col gap-6">
            <StatusPanel examId={exam.id} status={exam.status} unfinishedAttempts={unfinished} unscoredAttempts={unscored} dirty={false} />
            <Students
              examId={exam.id}
              status={exam.status}
              attempts={attempts}
              extendable={extendable}
              afterExamPending={afterExamPending}
              highlightsPending={highlightsPending}
            />
            {codeShown && (
              <div id={ROSTER_ANCHORS.code}>
                <ExamCode examId={exam.id} examCode={exam.examCode} editable={examCodeEditable(exam.status)} />
              </div>
            )}
            {extendable && (
              <div id={ROSTER_ANCHORS.extension}>
                <TimeExtension examId={exam.id} formId={EXTENSION_FORM_ID} />
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

type RosterAttempts = NonNullable<Awaited<ReturnType<typeof getExamRoster>>>["attempts"];

/**
 * 학생 목록 칸 (단계 줄의 응시 중·채점이 바로 이 칸으로 온다).
 * 채점 중이고 하이라이트가 다 준비됐으면 주 버튼 [다음 미채점 학생 채점하기]: 가명 순으로 처음 만나는 미채점 응시로 간다.
 */
function Students({
  examId,
  status,
  attempts,
  extendable,
  afterExamPending,
  highlightsPending,
}: {
  examId: number;
  status: ExamStatus;
  attempts: RosterAttempts;
  extendable: boolean;
  afterExamPending: number;
  highlightsPending: number;
}) {
  const exam = { id: examId, status };
  const gradeNext = exam.status === "grading" && highlightsPending === 0 && attempts.some((a) => a.status === "completed");
  const next = gradeNext ? firstUnscored(attempts) : null;
  return (
    <section id={STUDENTS_ANCHOR} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{profText.rosterTitle}</h2>
        <div className="flex flex-wrap items-center gap-3">
          {(exam.status === "grading" || exam.status === "graded") && (
            <a href={`/prof/exams/${exam.id}/scores.csv`} className="btn btn-secondary btn-sm" title={profText.scoresCsvNote}>
              {profText.scoresCsv}
            </a>
          )}
          {gradeNext &&
            (next !== null ? (
              <Link href={`/prof/exams/${exam.id}/attempts/${next}`} className="btn btn-primary">
                {profText.rosterGradeNext(attempts.filter(needsScore).length)}
              </Link>
            ) : (
              <span className="text-sm font-medium text-emerald-700">{profText.rosterAllScored}</span>
            ))}
        </div>
      </div>
      {afterExamPending > 0 && (AFTER_EXAM_STATUSES as readonly ExamStatus[]).includes(exam.status) && <AfterExam examId={exam.id} pending={afterExamPending} />}
      {attempts.length === 0 ? (
        <p className="card text-zinc-600">{profText.noAttempts}</p>
      ) : (
        <div className="table-wrap">
          <table className="table [&_td]:px-3 [&_th]:px-3">
            <thead>
              <tr>
                {extendable && <th className="w-8" aria-label={profText.extensionTitle} />}
                <th>{profText.pseudonym}</th>
                <th>{profText.attemptStatusLabel}</th>
                <th>{profText.languageLabel}</th>
                <th>{profText.extensionColumn}</th>
                <th>{profText.scoredLabel}</th>
                <th>{profText.verdictTitle}</th>
                <th>{profText.rosterRefusedLabel}</th>
                <th>{profText.rosterReportedLabel}</th>
                <th>{profText.rosterPasteLabel}</th>
                <th>{profText.rosterAwayLabel}</th>
                <th>{profText.rosterDirectAskLabel}</th>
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
                  <td className="whitespace-nowrap">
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
                  <td className="text-xs">
                    {a.signals.rounds === "unjudged" ? (
                      <span className="text-zinc-600">{profText.rosterRoundsUnjudged}</span>
                    ) : a.signals.rounds ? (
                      <VerdictBadge verdict={a.signals.rounds} />
                    ) : (
                      <VerdictTallyBadges tally={a.signals.verdicts} />
                    )}
                  </td>
                  <td className="tabular-nums">{a.signals.refused}</td>
                  <td className="tabular-nums">{a.signals.reported}</td>
                  <td className="tabular-nums">{a.pastes}</td>
                  <td className="tabular-nums">{a.away}</td>
                  <td className="text-xs">{a.directAsks.map((r) => profText.directAskReasons[r]).join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
