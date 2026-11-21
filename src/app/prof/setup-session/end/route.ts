import { professorRoute } from "@/app/prof/professor-route";
import { endSetupSession } from "@/lib/professor/write/status";

// S1 작업 시간 기록 끝내기. 화면이 숨겨지거나 닫힐 때 브라우저가 sendBeacon으로 보낸다 (서버 액션은 화면이 닫히는 중에 보낼 수 없다).
// 다른 사이트에서 보낸 요청은 받지 않는다. 교수 확인·대상 확인은 write/status.ts가 한다. 응답 본문은 없다 (sendBeacon은 읽지 않는다).
const empty = (status: number) => () => new Response(null, { status });

export async function POST(request: Request): Promise<Response> {
  return professorRoute(request, {
    logLabel: "setup-session/end",
    forbidden: empty(403),
    unauthorized: empty(401),
    failed: empty(500),
    handle: async () => {
      let body: unknown;
      try {
        body = JSON.parse(await request.text());
      } catch {
        return new Response(null, { status: 400 });
      }
      const { examId, sessionId } = (body ?? {}) as { examId?: unknown; sessionId?: unknown };
      await endSetupSession({ examId, sessionId });
      return new Response(null, { status: 204 });
    },
  });
}
