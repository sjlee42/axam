// 강의자료 PDF를 쪽 글자로 옮기기 (약속_강의자료글자 3절). 화면이 끝날 때까지 이어 부른다. 본문은 없고, 어느 쪽을 옮길지는 서버가 DB에서 고른다.
// 서버 액션이 아니라 따로 둔 경로다: 서버 액션은 한 화면에서 차례로 돌아, 변환(최대 240초) 동안 설정 저장이 뒤로 밀린다.
import type { ConvertResult } from "@/lib/professor/material-convert-core";
import { convertMaterial } from "@/lib/professor/write/materials";

import { professorRoute } from "@/app/prof/professor-route";

/** 한 바퀴 240초(CONVERT_ROUND_MS) + PDF 받기·DB 쓰기 여유. Vercel Hobby의 최대다. 변환 임대(CONVERT_LEASE_SECONDS)와 같다. */
export const maxDuration = 300;

export type ConvertResponse = ConvertResult | { ok: false; reason: "unauthorized" };

export async function POST(request: Request, ctx: RouteContext<"/prof/exams/[examId]/materials/[materialId]/convert">): Promise<Response> {
  const { examId, materialId } = await ctx.params;
  return professorRoute(request, {
    logLabel: "material convert failed",
    // 다른 사이트의 페이지가 교수 브라우저로 보내는 요청 (화면은 로그인 없음과 같이 다룬다).
    forbidden: () => Response.json({ ok: false, reason: "unauthorized" } satisfies ConvertResponse, { status: 403 }),
    unauthorized: () => Response.json({ ok: false, reason: "unauthorized" } satisfies ConvertResponse, { status: 401 }),
    failed: () => Response.json({ ok: false, reason: "error" } satisfies ConvertResponse),
    handle: async () => Response.json((await convertMaterial({ examId: Number(examId), materialId: Number(materialId) })) satisfies ConvertResponse),
  });
}
