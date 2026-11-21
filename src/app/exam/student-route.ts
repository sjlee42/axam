// 학생 route(ask·followup·translation)의 공통 뼈대: 다른 사이트 요청 막기 → 처리 → 세션 오류·예상 못 한 오류를 응답으로 바꾸기.
import { sameOrigin } from "@/lib/same-origin";
import { StudentSessionError, type SessionProblem } from "@/lib/student/session-core";

type FailureReason<T> = T extends { ok: false; reason: infer R } ? R : never;

/** 다른 사이트에서 온 요청(403)의 응답. 세 route가 같은 이유를 쓴다: 우리 화면이 잘못 막혔을 때(프록시·도메인 설정) 화면이 알아볼 수 있게. */
export type Forbidden = { ok: false; reason: "forbidden" };

export type StudentRouteOptions<T> = {
  /** 예상 못 한 오류에 돌려줄 이유 (서버 로그에는 오류를 남긴다). */
  fallbackReason: FailureReason<T>;
  logLabel: string;
  /** 응답 본문 또는 (본문이 틀린 요청처럼) 상태 코드를 정한 Response. */
  handle: () => Promise<T | Response>;
};

export async function studentRoute<T>(request: Request, opts: StudentRouteOptions<T>): Promise<Response> {
  // 다른 사이트의 페이지가 학생 브라우저로 보내는 요청을 받지 않는다 (쿠키는 sameSite=lax지만 한 겹 더).
  if (!sameOrigin(request.headers.get("origin"), request.headers.get("host"))) {
    return Response.json({ ok: false, reason: "forbidden" } satisfies Forbidden, { status: 403 });
  }
  try {
    const result = await opts.handle();
    return result instanceof Response ? result : Response.json(result);
  } catch (e) {
    if (e instanceof StudentSessionError) return Response.json({ ok: false, reason: e.problem } satisfies { ok: false; reason: SessionProblem });
    console.error(opts.logLabel, e);
    return Response.json({ ok: false, reason: opts.fallbackReason });
  }
}
