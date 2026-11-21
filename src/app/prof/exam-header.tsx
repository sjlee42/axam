import Link from "next/link";

import type { ExamStatus } from "@/lib/db-enums";
import { EXAM_STEPS, stepHref, stepProgress, type ExamStep } from "@/lib/professor/exam-steps-core";

import { StatusBadge } from "./parts";
import { profText } from "./text";

/**
 * 시험 화면(문항 설정 · 누수 점검 · 학생 목록) 맨 위: 내 시험으로 · 시험 제목 · 상태 · 단계 줄.
 * 단계 줄(작성 중 → 점검 중 → 준비 완료 → 응시 중 → 채점)을 누르면 그 단계의 일을 하는 화면으로 간다 (exam-steps-core).
 * 숫자 동그라미는 시험이 어디까지 왔는지, 밑줄은 지금 보고 있는 단계다. actions에는 지우기 같은 버튼을 넣는다.
 */
export function ExamHeader({
  examId,
  title,
  status,
  viewing,
  actions,
}: {
  examId: number;
  title: string;
  status: ExamStatus;
  viewing: ExamStep;
  actions?: React.ReactNode;
}) {
  return (
    <div className="exam-header">
      <div className="exam-header-inner">
        <Link href="/prof" className="self-start text-sm text-zinc-500 hover:text-brand-700">
          {profText.backToExams}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 className="min-w-0">{title}</h1>
            <StatusBadge status={status} />
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
        <nav className="tabs gap-3" aria-label={profText.examTabsLabel}>
          {EXAM_STEPS.map((step, i) => (
            <StepLink key={step} examId={examId} step={step} index={i} status={status} viewing={step === viewing} />
          ))}
        </nav>
      </div>
    </div>
  );
}

const CIRCLE = {
  past: "bg-brand-100 text-brand-700",
  current: "bg-brand-600 text-white",
  future: "border border-zinc-300 text-zinc-400",
} as const;

function StepLink({ examId, step, index, status, viewing }: { examId: number; step: ExamStep; index: number; status: ExamStatus; viewing: boolean }) {
  const progress = stepProgress(step, status);
  const label = step === "grading" && status === "graded" ? `${profText.stepGrading} ${profText.stepDone}` : step === "grading" ? profText.stepGrading : profText.examStatus[step];
  return (
    <>
      {index > 0 && (
        <span aria-hidden className="self-center pb-2 text-zinc-300">
          →
        </span>
      )}
      <Link
        href={stepHref(examId, step)}
        className="tab flex items-center gap-2"
        aria-current={viewing ? "page" : undefined}
        title={profText.stepGoesTo[step]}
      >
        <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${CIRCLE[progress]}`}>{index + 1}</span>
        <span className={progress === "future" && !viewing ? "text-zinc-400" : undefined}>{label}</span>
      </Link>
    </>
  );
}
