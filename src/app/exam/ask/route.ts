// 시험 AI 질문 (구현순서 B-4). 서버 액션이 아니라 따로 둔 경로다:
// 서버 액션은 한 화면에서 차례로 돌아서, AI 응답(최대 30초)을 기다리는 동안 자동 저장이 뒤로 밀린다.
// 시간이 끝나는 순간의 마지막 저장이 밀리면 DB 여유 15초를 넘겨 글이 사라질 수 있다.
// 응시는 쿠키 세션에서만 꺼낸다 (서버 규칙 1). 요청 본문에는 소문항 번호와 질문만 있다.
import { askExamAi, type AskResult } from "@/lib/student/exam";
import { StudentSessionError, type SessionProblem } from "@/lib/student/session";
import { sameOrigin } from "../same-origin";

/** Claude 30초 + 자료 읽기·DB 쓰기 여유. */
export const maxDuration = 60;

export type AskResponse = AskResult | { ok: false; reason: SessionProblem };

export async function POST(request: Request): Promise<Response> {
  // 다른 사이트의 페이지가 학생 브라우저로 보내는 요청을 받지 않는다 (쿠키는 sameSite=lax지만 한 겹 더).
  const origin = request.headers.get("origin");
  if (!sameOrigin(origin, request.headers.get("host"))) {
    return Response.json({ ok: false, reason: "invalid_input" } satisfies AskResponse, { status: 403 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, reason: "invalid_input" } satisfies AskResponse, { status: 400 });
  }
  try {
    return Response.json((await askExamAi(body as { subquestionId: number; question: string })) satisfies AskResponse);
  } catch (e) {
    if (e instanceof StudentSessionError) return Response.json({ ok: false, reason: e.problem } satisfies AskResponse);
    console.error("exam ai ask failed", e);
    return Response.json({ ok: false, reason: "ai_unavailable" } satisfies AskResponse);
  }
}
