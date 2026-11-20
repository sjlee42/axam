import { scoresCsv } from "@/lib/professor/export-core";
import { getScoresExport, ProfessorAuthError, requireProfessor } from "@/lib/professor/read";

import { profText } from "../../../text";

// 점수 CSV 받기 (C-5 7). 교수의 로그인 정보로만 읽는다 (RLS가 자기 시험만 보여 준다). 읽기만 하므로 GET.
export async function GET(_request: Request, ctx: RouteContext<"/prof/exams/[examId]/scores.csv">): Promise<Response> {
  const examId = Number((await ctx.params).examId);
  try {
    const professor = await requireProfessor();
    const data = await getScoresExport(professor, examId, (s) => profText.attemptStatus[s]);
    if (!data) return new Response(null, { status: 404 });
    const name = `${data.title}_점수.csv`;
    return new Response(scoresCsv(data.source), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="scores.csv"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof ProfessorAuthError) return new Response(null, { status: 401 });
    throw e;
  }
}
