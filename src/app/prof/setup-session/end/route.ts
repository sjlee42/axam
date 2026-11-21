import { sameOrigin } from "@/app/exam/same-origin";
import { ProfessorAuthError } from "@/lib/professor/read/auth";
import { endSetupSession } from "@/lib/professor/write/status";

// S1 작업 시간 기록 끝내기. 화면이 숨겨지거나 닫힐 때 브라우저가 sendBeacon으로 보낸다 (서버 액션은 화면이 닫히는 중에 보낼 수 없다).
// 다른 사이트에서 보낸 요청은 받지 않는다. 교수 확인·대상 확인은 write/status.ts가 한다.
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request.headers.get("origin"), request.headers.get("host"))) return new Response(null, { status: 403 });
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return new Response(null, { status: 400 });
  }
  const { examId, sessionId } = (body ?? {}) as { examId?: unknown; sessionId?: unknown };
  try {
    await endSetupSession({ examId, sessionId });
  } catch (e) {
    if (e instanceof ProfessorAuthError) return new Response(null, { status: 401 });
    console.error("setup-session/end", e);
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 204 });
}
