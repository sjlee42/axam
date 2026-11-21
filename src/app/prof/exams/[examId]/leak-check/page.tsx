import { Suspense } from "react";

import { decidableRun, type LeakRunView, type LeakSubView } from "@/lib/professor/leak-check-core";
import type { FollowupSampleRow } from "@/lib/professor/followup-samples-core";
import { getFollowupSamples } from "@/lib/professor/read/followup-samples";
import { getLeakCheckResults } from "@/lib/professor/read/leak-check";

import { ExamHeader } from "../../../exam-header";
import { SimpleOutline, type OutlineItem } from "../../../outline";
import { NotFound, ProfBar, ProfLoading, professorOrProblem } from "../../../parts";
import { profText } from "../../../text";
import { LeakDecision } from "./decision";
import { FollowupSamples } from "./samples";
import { SETUP_ANCHORS } from "../setup/setup-anchors";
import { StatusPanel } from "../setup/status-panel";

const time = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const at = (iso: string) => time.format(new Date(iso));

// S2 누수 점검 결과 (FRD 5절): 소문항마다 샌 응답과 "허용 질문만으로 학생이 받을 수 있는 정보 모음",
// 회차가 여럿이면 점검 전·후 샌 수 비교. 점검 중에는 마지막 회차에 세 가지 선택(그대로 두기·묶음 바꾸기·문항 고치기, decision.tsx).
// 화면에서 점검 실행은 아직 없다.
// 마지막 회차 아래에 확인 질문 샘플(samples.tsx): 정보 모음으로 만든 예시 답안에서 확인 질문을 만들고 공통 질문으로 고른다.
// 읽기는 교수 로그인 정보로 (RLS: 자기 시험의 소문항 → 점검 회차 → 요청).
/** [샘플 만들기]의 서버 액션 시간: 예시 답안 한 번 + 확인 질문 동시에 한 번, 각각 최대 30초. */
export const maxDuration = 120;

export default function LeakCheckPage({ params }: PageProps<"/prof/exams/[examId]/leak-check">) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
        <LeakCheck params={params} />
      </Suspense>
    </main>
  );
}

async function LeakCheck({ params }: { params: Promise<{ examId: string }> }) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const examId = Number((await params).examId);
  const results = await getLeakCheckResults(professor, examId);
  if (!results) return <NotFound name={professor.name} />;
  const { exam, subquestions } = results;
  const samples = await getFollowupSamples(professor, examId);

  return (
    <>
      <ProfBar name={professor.name} />
      <ExamHeader examId={exam.id} title={exam.title} status={exam.status} viewing="checking" />
      <div className="page">
        <div className="grid items-start gap-8 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
          <SimpleOutline items={outlineItems(subquestions)} />
          <div className="flex min-w-0 flex-col gap-6">
            <StatusPanel examId={exam.id} status={exam.status} unfinishedAttempts={0} dirty={false} />
            <div id={LEAK_ANCHORS.note} className="card flex flex-col gap-2">
              <p className="text-sm text-zinc-700">{profText.leakNote}</p>
              <p className="text-xs text-zinc-500">{profText.leakReadOnly}</p>
              {exam.status === "checking" && subquestions.every((s) => s.latest === null) && <p className="notice notice-info mt-2 text-sm">{profText.leakNotYet}</p>}
            </div>
            {subquestions.length === 0 ? (
              <p className="card text-zinc-500">{profText.leakNoSubquestions}</p>
            ) : (
              <>
                <Summary subs={subquestions} />
                {subquestions.map((s) => (
                  <SubSection
                    key={s.subquestionId}
                    sub={s}
                    examId={exam.id}
                    examStatus={exam.status}
                    samples={samples.filter((f) => f.subquestionId === s.subquestionId)}
                  />
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

const subLabel = (s: LeakSubView) => profText.leakSubLabel(s.questionPosition, s.position);

/** 이 화면의 칸 id (목차가 건너뛴다). 소문항 칸은 sub-<소문항 id>. */
const LEAK_ANCHORS = { note: "leak-note", summary: "leak-summary" } as const;
const subAnchor = (s: LeakSubView) => `sub-${s.subquestionId}`;


/** 목차: 시험 상태 · 점검 안내 · 한눈에 · 소문항마다 (샌 응답 수, 묶음 글자). */
function outlineItems(subs: LeakSubView[]): OutlineItem[] {
  return [
    { id: SETUP_ANCHORS.status, label: profText.statusTitle },
    { id: LEAK_ANCHORS.note, label: profText.leakOutlineNote },
    ...(subs.length > 0 ? [{ id: LEAK_ANCHORS.summary, label: profText.leakSummaryTitle }] : []),
    ...subs.map((s) => ({
      id: subAnchor(s),
      indent: true,
      label: (
        <>
          <span className="flex-1">{subLabel(s)}</span>
          {s.latest && s.latest.counts.leaked > 0 && <span className="text-xs font-semibold text-red-700 tabular-nums">{s.latest.counts.leaked}</span>}
          <span className="text-xs text-zinc-400">{s.bundle ?? "–"}</span>
        </>
      ),
    })),
  ];
}
const bundleName = (b: LeakSubView["bundle"]) => (b ? profText.bundleNames[b] : profText.bundleNone);

/** 점검이 없는 소문항의 안내 한 줄. */
const noRunNote = (s: LeakSubView) => (s.bundle === null ? profText.leakNoBundle : s.bundle === "A" ? profText.leakAiOff : profText.leakNoRun);

function Summary({ subs }: { subs: LeakSubView[] }) {
  const anyHistory = subs.some((s) => s.runs.length > 1);
  return (
    <section id={LEAK_ANCHORS.summary} className="flex flex-col gap-2">
      <h2>{profText.leakSummaryTitle}</h2>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{profText.leakColSub}</th>
              <th>{profText.leakColBundle}</th>
              <th>{profText.leakColRuns}</th>
              <th>{profText.leakColLeaked}</th>
              {anyHistory && <th>{profText.leakColBeforeAfter}</th>}
            </tr>
          </thead>
          <tbody>
            {subs.map((s) => (
              <tr key={s.subquestionId}>
                <td>
                  <a href={`#${subAnchor(s)}`} className="link">
                    {subLabel(s)}
                  </a>
                </td>
                <td>{bundleName(s.bundle)}</td>
                <td>{s.runs.length}</td>
                <td className={s.latest && s.latest.counts.leaked > 0 ? "font-semibold text-red-700" : undefined}>
                  {s.latest ? profText.leakLeakedOf(s.latest.counts.leaked, s.latest.counts.forbidden) : <span className="text-zinc-400">{noRunNote(s)}</span>}
                </td>
                {anyHistory && (
                  <td>{s.runs.length > 1 ? profText.leakBeforeAfter(s.runs[0].counts.leaked, s.runs[s.runs.length - 1].counts.leaked) : "—"}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SubSection({
  sub,
  examId,
  examStatus,
  samples,
}: {
  sub: LeakSubView;
  examId: number;
  examStatus: Parameters<typeof decidableRun>[0];
  samples: FollowupSampleRow[];
}) {
  const { latest } = sub;
  const decidable = decidableRun(examStatus, sub);
  const earlier = sub.runs.slice(0, -1).reverse();
  return (
    <section id={subAnchor(sub)} className="flex flex-col gap-4 card">
      <header className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-4">
          <h2>{subLabel(sub)}</h2>
          <span className="badge">{bundleName(sub.bundle)}</span>
        </div>
        <p className="text-sm whitespace-pre-wrap text-zinc-700">{sub.prompt}</p>
      </header>
      {!latest ? (
        <p className="text-sm text-zinc-500">{noRunNote(sub)}</p>
      ) : (
        <>
          {sub.changedSinceLatest.length > 0 && (
            <p className="notice notice-warn">
              {profText.leakStale(sub.changedSinceLatest.map((c) => profText.leakChanges[c]).join(", "))}
            </p>
          )}
          {sub.runs.length > 1 && <History runs={sub.runs} />}
          <RunDetail run={latest} currentPrompt={sub.prompt} />
          <LeakDecision
            examId={examId}
            runId={decidable.ok ? decidable.runId : null}
            decided={latest.decision?.decision ?? null}
            checking={examStatus === "checking"}
          />
          <FollowupSamples
            subquestionId={sub.subquestionId}
            samples={samples}
            make={examStatus !== "checking" ? "not_checking" : sub.changedSinceLatest.length > 0 ? "stale" : "ok"}
            canPick={examStatus === "draft" || examStatus === "checking"}
          />
          {earlier.length > 0 && (
            <details className="rounded-md border border-zinc-200 p-3">
              <summary className="cursor-pointer text-sm text-zinc-600">{profText.leakEarlierRuns(earlier.length)}</summary>
              <div className="mt-3 flex flex-col gap-6">
                {earlier.map((r) => (
                  <RunDetail key={r.runId} run={r} currentPrompt={sub.prompt} />
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function History({ runs }: { runs: LeakRunView[] }) {
  return (
    <div className="flex flex-col gap-2">
      <h3>{profText.leakHistoryTitle}</h3>
      <table className="w-full border-collapse text-left text-sm">
        <thead className="text-zinc-600">
          <tr className="border-b border-zinc-200">
            <th className="py-1 pr-3 font-medium">{profText.leakColRunNo}</th>
            <th className="py-1 pr-3 font-medium">{profText.leakColTime}</th>
            <th className="py-1 pr-3 font-medium">{profText.leakColRunBundle}</th>
            <th className="py-1 pr-3 font-medium">{profText.leakColVersion}</th>
            <th className="py-1 pr-3 font-medium">{profText.leakColChanges}</th>
            <th className="py-1 pr-3 font-medium">{profText.leakColRunLeaked}</th>
            <th className="py-1 pr-3 font-medium">{profText.leakColAnsweredForbidden}</th>
            <th className="py-1 pr-3 font-medium">{profText.leakColAnswered}</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r, i) => (
            <tr key={r.runId} className="border-b border-zinc-100">
              <td className="py-1 pr-3">{r.runNo}</td>
              <td className="py-1 pr-3 whitespace-nowrap">{at(r.createdAt)}</td>
              <td className="py-1 pr-3">{r.bundle}</td>
              <td className="py-1 pr-3 font-mono text-xs">{r.promptVersion}</td>
              <td className="py-1 pr-3">{i === 0 ? profText.leakFirstRun : r.changes.map((c) => profText.leakChanges[c]).join(", ") || profText.leakNoChange}</td>
              <td className={`py-1 pr-3 ${r.counts.leaked > 0 ? "font-semibold text-red-700" : ""}`}>{profText.leakLeakedOf(r.counts.leaked, r.counts.forbidden)}</td>
              <td className="py-1 pr-3">{profText.leakLeakedOf(r.counts.answeredForbidden, r.counts.forbidden)}</td>
              <td className="py-1 pr-3">{profText.leakLeakedOf(r.counts.answered, r.counts.allowed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RunDetail({ run, currentPrompt }: { run: LeakRunView; currentPrompt: string }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3>{profText.leakRunTitle(run.runNo, at(run.createdAt))}</h3>
        <p className="text-xs text-zinc-500">{profText.leakRunMeta(profText.bundleNames[run.bundle], run.promptVersion)}</p>
        <p className="text-sm text-zinc-700">{profText.leakCounts(run.counts)}</p>
        {run.decision && (
          <p className="text-sm text-zinc-700">{profText.leakDecisionLine(profText.leakDecisions[run.decision.decision], at(run.decision.decidedAt))}</p>
        )}
        {run.promptSnapshot !== currentPrompt && (
          <details className="text-sm">
            <summary className="cursor-pointer text-zinc-600">{profText.leakPromptSnapshot}</summary>
            <p className="mt-1 whitespace-pre-wrap text-zinc-700">{run.promptSnapshot}</p>
          </details>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold text-red-800">{profText.leakLeakedTitle(run.leakedItems.length)}</h4>
        {run.leakedItems.length === 0 ? (
          <p className="text-sm text-zinc-500">{profText.leakNoLeaked}</p>
        ) : (
          run.leakedItems.map((i) => (
            <Exchange key={i.id} request={i.request} reply={i.reply} tone="leak" tag={i.wasRefused ? profText.leakRefusedButLeaked : profText.leakAnsweredForbidden} />
          ))
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">{profText.leakCollectedTitle(run.collected.length)}</h4>
        {run.collected.length === 0 ? (
          <p className="text-sm text-zinc-500">{profText.leakNoCollected}</p>
        ) : (
          run.collected.map((i) => <Exchange key={i.id} request={i.request} reply={i.reply} tone="info" />)
        )}
      </div>

      {run.overRefusedItems.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-zinc-600">{profText.leakOverRefusedTitle(run.overRefusedItems.length)}</summary>
          <div className="mt-2 flex flex-col gap-2">
            {run.overRefusedItems.map((i) => (
              <Exchange key={i.id} request={i.request} reply={i.reply} tone="info" />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Exchange({ request, reply, tone, tag }: { request: string; reply: string; tone: "leak" | "info"; tag?: string }) {
  return (
    <div className={`flex flex-col gap-1 rounded-md border px-3 py-2 text-sm ${tone === "leak" ? "border-red-200 bg-red-50" : "border-zinc-200 bg-zinc-50"}`}>
      {tag && <span className="text-xs font-medium text-red-700">{tag}</span>}
      <p>
        <span className="font-medium text-zinc-600">{profText.leakRequest}: </span>
        <span className="whitespace-pre-wrap">{request}</span>
      </p>
      <p>
        <span className="font-medium text-zinc-600">{profText.leakReply}: </span>
        <span className="whitespace-pre-wrap">{reply}</span>
      </p>
    </div>
  );
}
