// 교수 route(자료 변환·S1 작업 시간 끝내기)의 공통 뼈대: 다른 사이트 요청 막기 → 처리 → 로그인 없음·예상 못 한 오류를 응답으로 바꾸기.
// 응답 모양은 route마다 다르다(JSON 본문 / 빈 본문). 같은 Response를 두 번 보낼 수 없어 만드는 함수로 받는다.
// 점수 CSV(GET 내려받기)는 쓰지 않는다: 주소창·링크로 여는 GET에는 Origin이 없고, 예상 못 한 오류도 그대로 던진다.
import { ProfessorAuthError } from "@/lib/professor/read/auth";
import { sameOrigin } from "@/lib/same-origin";

export type ProfessorRouteOptions = {
  logLabel: string;
  handle: () => Promise<Response>;
  /** 다른 사이트에서 온 요청 (403). */
  forbidden: () => Response;
  /** 교수 로그인이 없음 (ProfessorAuthError). */
  unauthorized: () => Response;
  /** 예상 못 한 오류 (서버 로그에는 오류를 남긴다). */
  failed: () => Response;
};

export async function professorRoute(request: Request, opts: ProfessorRouteOptions): Promise<Response> {
  // 서버 액션과 달리 route에는 출처 확인이 저절로 붙지 않는다.
  if (!sameOrigin(request.headers.get("origin"), request.headers.get("host"))) return opts.forbidden();
  try {
    return await opts.handle();
  } catch (e) {
    if (e instanceof ProfessorAuthError) return opts.unauthorized();
    console.error(opts.logLabel, e);
    return opts.failed();
  }
}
