import Link from "next/link";
import { Suspense } from "react";

import { getMaterialText } from "@/lib/professor/read/setup";

import { NotFound, ProfBar, ProfLoading, professorOrProblem } from "../../../../parts";
import { profText } from "../../../../text";

/** PDF에서 이보다 글자가 적은 쪽은 "글자가 거의 없음"으로 표시한다 (그림·표만 있는 쪽을 옮기면 몇 글자만 남는다).
 * md·html 절은 제목만 있어도 짧을 수 있어 이 표시를 붙이지 않는다. */
const SPARSE_CHARS = 30;

type Flag = keyof typeof profText.materialTextFlags;
const flagOf = (body: string | null, unit: "page" | "section"): Flag | null => {
  if (body === null) return "pending";
  const chars = body.replace(/\s+/g, "").length;
  if (chars === 0) return "empty";
  return unit === "page" && chars < SPARSE_CHARS ? "sparse" : null;
};

// [글자 보기] (약속_강의자료글자 4절): 시험 AI가 읽는 옮긴 글자를 쪽·절마다 읽기 전용으로 보여 준다.
// html 자료는 원문 태그가 글자에 들어 있으므로 글자로만 그린다 (dangerouslySetInnerHTML 금지).
export default function MaterialTextPage({ params }: PageProps<"/prof/exams/[examId]/materials/[materialId]">) {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense fallback={<ProfLoading />}>
        <MaterialText params={params} />
      </Suspense>
    </main>
  );
}

async function MaterialText({ params }: { params: Promise<{ examId: string; materialId: string }> }) {
  const { professor, problem } = await professorOrProblem();
  if (!professor) return problem;
  const p = await params;
  const examId = Number(p.examId);
  const text = await getMaterialText(professor, examId, Number(p.materialId));
  if (!text) return <NotFound name={professor.name} />;

  const at = text.unit === "section" ? profText.profSection : profText.profPage;
  const pages = text.pages.map((pg) => ({ ...pg, flag: flagOf(pg.body, text.unit) }));
  const flagged = pages.filter((pg) => pg.flag !== null);

  return (
    <>
      <ProfBar name={professor.name} />
      <div className="page">
        <nav className="subnav">
          <Link href={`/prof/exams/${examId}/setup`}>{profText.setupLink}</Link>
        </nav>
        <header className="flex flex-col gap-1">
          <h1>{profText.materialTextTitle}</h1>
          <p className="text-zinc-600">{text.fileName}</p>
        </header>
        <div className="card flex flex-col gap-2 text-sm">
          <p className="text-zinc-700">{profText.materialTextNote}</p>
          <p className="text-zinc-500">{profText.materialTextSummary(flagged.length, profText.unitCount[text.unit](pages.length))}</p>
          {flagged.length > 0 && (
            <ul className="flex flex-wrap gap-x-3 gap-y-1">
              {flagged.map((pg) => (
                <li key={pg.page}>
                  <a href={`#u${pg.page}`} className="text-brand-700 hover:underline">
                    {at(pg.page)} · {profText.materialTextFlags[pg.flag!]}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ol className="flex flex-col gap-3">
          {pages.map((pg) => (
            <li key={pg.page} id={`u${pg.page}`} className="card flex scroll-mt-4 flex-col gap-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-base">{at(pg.page)}</h2>
                {pg.flag && <span className={`badge ${pg.flag === "pending" ? "" : "bg-amber-100 text-amber-900"}`}>{profText.materialTextFlags[pg.flag]}</span>}
              </div>
              {pg.body !== null && pg.body.trim() !== "" && (
                <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-zinc-800">{pg.body}</pre>
              )}
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
