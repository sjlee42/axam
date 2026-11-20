// 번역 확인 준비 (구현순서 B-7 기본). 확인 질문 준비와 같은 까닭으로 서버 액션이 아니라 따로 둔 경로다:
// 답안 칸마다 번역 → 역번역 → 뜻 비교로 Claude를 차례로 세 번 부른다 (칸끼리는 동시에). 응시는 쿠키 세션에서만 꺼낸다.
// 요청 본문은 { retry: true }(학생이 [다시 시도]를 누름)뿐이고, 없거나 다르면 처음 여는 것으로 본다.
import { prepareTranslationCheck, type TranslationCheckView } from "@/lib/student/exam";
import { StudentSessionError, type SessionProblem } from "@/lib/student/session";
import { sameOrigin } from "../same-origin";

/** 칸마다 Claude 세 번(각 최대 30초, 실패하면 한 번 더). 그보다 길면 화면이 다시 부른다 (이미 넣은 번역은 다시 하지 않는다). */
export const maxDuration = 300;

export type TranslationCheckResponse = TranslationCheckView | { ok: false; reason: SessionProblem | "unavailable" };

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (!sameOrigin(origin, request.headers.get("host"))) {
    return Response.json({ ok: false, reason: "wrong_stage" } satisfies TranslationCheckResponse, { status: 403 });
  }
  try {
    const body: unknown = await request.json().catch(() => null);
    const retry = typeof body === "object" && body !== null && (body as { retry?: unknown }).retry === true;
    return Response.json((await prepareTranslationCheck({ retry })) satisfies TranslationCheckResponse);
  } catch (e) {
    if (e instanceof StudentSessionError) return Response.json({ ok: false, reason: e.problem } satisfies TranslationCheckResponse);
    console.error("translation check prepare failed", e);
    return Response.json({ ok: false, reason: "unavailable" } satisfies TranslationCheckResponse);
  }
}
