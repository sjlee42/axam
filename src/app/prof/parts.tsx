import Link from "next/link";
import { redirect } from "next/navigation";

import { ProfessorAuthError, requireProfessor, type Professor } from "@/lib/professor/read";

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

function NotProfessor() {
  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4 px-4 py-16">
      <p>{profText.notProfessor}</p>
      <LogoutButton />
    </div>
  );
}

export function LogoutButton() {
  return (
    <form action={logoutAction}>
      <button type="submit" className="rounded-md border border-zinc-300 px-3 py-1 hover:bg-zinc-100">
        {profText.logoutButton}
      </button>
    </form>
  );
}

export function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-16 text-zinc-600">
      <p>{profText.notFound}</p>
      <Link href="/prof" className="text-sm hover:underline">
        {profText.backToExams}
      </Link>
    </div>
  );
}
