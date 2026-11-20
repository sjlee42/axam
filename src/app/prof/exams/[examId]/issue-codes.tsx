"use client";

import { useState, useTransition } from "react";

import { issuedCsv, type IssuedCode, type IssueResult } from "@/lib/professor/codes-core";

import { issueAccessCodesAction } from "../../actions";
import { profText } from "../../text";

/**
 * 응시 코드 발급 (codes-core). 학번·코드 짝은 서버가 다시 보여 주지 않으므로(실명 대응표는 서버만 읽는다) 발급한 결과를 여기서
 * 보여 주고 파일로 받게 한다. 화면을 떠나면 사라진다.
 */
export function IssueCodes({ examId, examTitle }: { examId: number; examTitle: string }) {
  const [roster, setRoster] = useState("");
  const [issued, setIssued] = useState<IssuedCode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const describe = (r: Exclude<IssueResult, { ok: true }> | { ok: false; reason: "not_logged_in" | "error" }) => {
    if (r.reason === "roster") {
      const p = r.problem;
      return profText.rosterProblems[p.problem](p.line);
    }
    if (r.reason === "duplicate_student") return profText.duplicateStudent(r.studentNo);
    return profText.codeErrors[r.reason] ?? profText.codeErrors.error;
  };

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const r = await issueAccessCodesAction({ examId, roster });
      if (r.ok) {
        setIssued(r.issued);
        setRoster("");
      } else setError(describe(r));
    });
  };

  const download = () => {
    if (!issued) return;
    const blob = new Blob([issuedCsv(issued)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${examTitle} 응시 코드.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5 text-sm">
      <h2 className="text-lg font-semibold">{profText.codesTitle}</h2>
      <p className="text-zinc-500">{profText.codesNote}</p>
      <textarea
        rows={5}
        value={roster}
        disabled={pending}
        placeholder={profText.codesPlaceholder}
        onChange={(e) => setRoster(e.target.value)}
        className="rounded-md border border-zinc-300 px-3 py-2 font-mono outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
      />
      <button
        type="button"
        disabled={pending || roster.trim() === ""}
        onClick={submit}
        className="self-start rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-40"
      >
        {pending ? profText.issuing : profText.issueCodes}
      </button>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {issued && (
        <div className="flex flex-col gap-2 rounded-md bg-emerald-50 p-4">
          <p className="font-medium text-emerald-900">{profText.issuedTitle(issued.length)}</p>
          <p className="text-emerald-900">{profText.issuedWarn}</p>
          <button type="button" onClick={download} className="self-start rounded-md border border-emerald-700 px-3 py-1 text-emerald-900 hover:bg-emerald-100">
            {profText.downloadCsv}
          </button>
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="text-emerald-900">
                <th className="py-1 pr-3 font-medium">{profText.studentNo}</th>
                <th className="py-1 pr-3 font-medium">{profText.studentName}</th>
                <th className="py-1 pr-3 font-medium">{profText.accessCode}</th>
                <th className="py-1 font-medium">{profText.pseudonym}</th>
              </tr>
            </thead>
            <tbody>
              {issued.map((r) => (
                <tr key={r.accessCode} className="border-t border-emerald-200">
                  <td className="py-1 pr-3">{r.studentNo}</td>
                  <td className="py-1 pr-3">{r.name}</td>
                  <td className="py-1 pr-3 font-mono">{r.accessCode}</td>
                  <td className="py-1 font-mono">{r.pseudonym}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
