// 확인 질문 준비 (구현순서 B-5). 서버 액션이 아니라 따로 둔 경로다: 소문항마다 Claude를 부르므로(동시에, 최대 30초) 오래 걸린다.
// 서버 액션은 한 화면에서 차례로 돌아서, 그동안 다른 동작이 밀린다. 응시는 쿠키 세션에서만 꺼낸다 (서버 규칙 1). 요청 본문은 없다.
import { prepareFollowup, type PrepareResult } from "@/lib/student/exam";
import type { SessionProblem } from "@/lib/student/session";

import { studentRoute } from "../student-route";

/** Claude 30초 + 문장 나누기·DB 쓰기 여유. */
export const maxDuration = 60;

export type PrepareResponse = PrepareResult | { ok: false; reason: SessionProblem | "unavailable" };

export async function POST(request: Request): Promise<Response> {
  return studentRoute<PrepareResponse>(request, {
    forbiddenReason: "wrong_stage",
    fallbackReason: "unavailable",
    logLabel: "followup prepare failed",
    handle: () => prepareFollowup(),
  });
}
