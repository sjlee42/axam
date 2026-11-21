// 번역 확인 준비 (구현순서 B-7 기본). 확인 질문 준비와 같은 까닭으로 서버 액션이 아니라 따로 둔 경로다:
// 답안 칸마다 번역 → 역번역 → 뜻 비교로 Claude를 차례로 세 번 부른다 (칸끼리는 동시에). 응시는 쿠키 세션에서만 꺼낸다.
// 요청 본문은 { retry: true }(학생이 [다시 시도]를 누름)뿐이고, 없거나 다르면 처음 여는 것으로 본다.
import { prepareTranslationCheck, type TranslationCheckView } from "@/lib/student/exam";
import type { SessionProblem } from "@/lib/student/session";

import { studentRoute } from "../student-route";

/** 칸마다 Claude 세 번(각 최대 30초, 실패하면 한 번 더). 그보다 길면 화면이 다시 부른다 (이미 넣은 번역은 다시 하지 않는다). */
export const maxDuration = 300;

export type TranslationCheckResponse = TranslationCheckView | { ok: false; reason: SessionProblem | "unavailable" };

export async function POST(request: Request): Promise<Response> {
  return studentRoute<TranslationCheckResponse>(request, {
    forbiddenReason: "wrong_stage",
    fallbackReason: "unavailable",
    logLabel: "translation check prepare failed",
    handle: async () => {
      const body: unknown = await request.json().catch(() => null);
      const retry = typeof body === "object" && body !== null && (body as { retry?: unknown }).retry === true;
      return prepareTranslationCheck({ retry });
    },
  });
}
