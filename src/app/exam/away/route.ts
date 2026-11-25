// 창 벗어남 기록 (나감·돌아옴). 서버 액션이 아니라 따로 둔 경로다:
// 서버 액션은 한 화면에서 차례로 돌아서 자동 저장 뒤로 밀리고, 탭이 숨는 순간에는 fetch keepalive로 보내야 끝까지 간다.
// 응시는 쿠키 세션에서만 꺼낸다. 화면은 결과를 보지 않는다 (실패해도 응시는 그대로).
import { recordAway } from "@/lib/student/exam";
import type { AwayResult } from "@/lib/student/away-core";
import type { SessionProblem } from "@/lib/student/session";

import { studentRoute, type Forbidden } from "../student-route";

export type AwayResponse = AwayResult | { ok: false; reason: SessionProblem | "unavailable" } | Forbidden;

export async function POST(request: Request): Promise<Response> {
  return studentRoute<AwayResponse>(request, {
    fallbackReason: "unavailable",
    logLabel: "away event failed",
    handle: async () => {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ ok: false, reason: "invalid_input" } satisfies AwayResponse, { status: 400 });
      }
      return recordAway(body);
    },
  });
}
