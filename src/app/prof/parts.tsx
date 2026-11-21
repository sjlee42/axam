import Link from "next/link";
import { redirect } from "next/navigation";

import type { ExamStatus } from "@/lib/db-enums";
import { ProfessorAuthError, requireProfessor, type Professor } from "@/lib/professor/read/auth";

import { logoutAction } from "./actions";
import { profText } from "./text";

/** 교수 화면마다 맨 먼저: 로그인 안 됐으면 로그인 화면으로, 교수가 아니면 안내 화면. */
export async function professorOrProblem(): Promise<{ professor: Professor; problem?: never } | { professor?: never; problem: React.ReactNode }> {
  try {
    return { professor: await requireProfessor() };
  } catch (e) {
    if (e instanceof ProfessorAuthError) {
      if (e.problem === "not_logged_in") redirect("/prof/login");
      return { problem: <NotProfessor /> };
    }
    throw e;
  }
}

/** 교수 화면 맨 위 바. 로그인한 교수면 이름과 로그아웃을 보인다. */
export function ProfBar({ name }: { name?: string }) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/prof" className="topbar-title">
          <span className="brand-mark" aria-hidden>
            AX
          </span>
          <span>{profText.appName}</span>
          <span className="role-chip">{profText.roleName}</span>
        </Link>
        {name !== undefined && (
          <div className="flex items-center gap-3 text-sm text-zinc-600">
            <span>{name}</span>
            <LogoutButton />
          </div>
        )}
      </div>
    </header>
  );
}

/** 시험 상태 배지. 상태마다 색이 다르다 (globals.css .status-*). */
export function StatusBadge({ status }: { status: ExamStatus }) {
  return <span className={`badge status status-${status}`}>{profText.examStatus[status]}</span>;
}

/** 교수 화면을 불러오는 동안 (Suspense fallback). */
export function ProfLoading() {
  return (
    <>
      <ProfBar />
      <p className="page text-zinc-500">…</p>
    </>
  );
}

function NotProfessor() {
  return (
    <>
      <ProfBar />
      <div className="page max-w-md py-16">
        <p>{profText.notProfessor}</p>
        <div>
          <LogoutButton />
        </div>
      </div>
    </>
  );
}

export function LogoutButton() {
  return (
    <form action={logoutAction}>
      <button type="submit" className="btn btn-secondary btn-sm">
        {profText.logoutButton}
      </button>
    </form>
  );
}

export function NotFound({ name }: { name?: string }) {
  return (
    <>
      <ProfBar name={name} />
      <div className="page py-16 text-zinc-600">
        <p>{profText.notFound}</p>
        <Link href="/prof" className="link text-sm">
          {profText.backToExams}
        </Link>
      </div>
    </>
  );
}
