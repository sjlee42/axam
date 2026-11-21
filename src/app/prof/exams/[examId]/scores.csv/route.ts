import { scoresCsv } from "@/lib/professor/export-core";
import { ProfessorAuthError, requireProfessor } from "@/lib/professor/read/auth";
import { getScoresExport } from "@/lib/professor/read/scores-csv";
import { identitiesForScoresCsv } from "@/lib/professor/write/grading";

import { profText } from "../../../text";

// 점수 CSV 받기 (C-5 7). 교수의 로그인 정보로만 읽는다 (RLS가 자기 시험만 보여 준다). 읽기만 하므로 GET.
// 채점 완료면 학번·이름 칸을 더한다 (자기 시험·채점 완료를 확인한 뒤 서버가 실명표를 읽는다, write/grading.ts).
export async function GET(_request: Request, ctx: RouteContext<"/prof/exams/[examId]/scores.csv">): Promise<Response> {
  const examId = Number((await ctx.params).examId);
  try {
    const professor = await requireProfessor();
    const data = await getScoresExport(professor, examId, (s) => profText.attemptStatus[s]);
    if (!data) return new Response(null, { status: 404 });
    const identities = await identitiesForScoresCsv(professor, examId);
    const name = `${data.title}_점수.csv`;
    return new Response(scoresCsv(data.source, identities), {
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
