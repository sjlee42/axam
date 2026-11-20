// 시험 AI 답의 인용 쪽 표시. FRD 1절: 답변과 근거는 늘 "파일 이름 · 쪽 번호"를 가리킨다.
// 자료 번호(자료 1·자료 2)를 응답마다 다시 매기면 같은 번호가 다른 파일을 가리킬 수 있어 이름을 쓴다.
import type { PageRef } from "@/lib/exam-ai/judge";

import type { t } from "./i18n";

/** 쪽 표시에 쓰는 글만 받는다 (교수 답안지도 같은 함수로 "파일 이름 · 쪽"을 만든다). */
type Text = Pick<ReturnType<typeof t>, "aiPage" | "aiCited">;

/** 자료는 시험의 자료 순서대로, 쪽은 인용한 순서대로. 목록에 없는 자료는 이름 없이 쪽만. */
export function citedLabel(pages: PageRef[], materials: { materialId: number; title: string }[], text: Text): string {
  const order = new Map(materials.map((m, i) => [m.materialId, i]));
  const ids = [...new Set(pages.map((p) => p.material_id))].sort(
    (a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || a - b,
  );
  const parts = ids.map((id) => {
    const list = pages.filter((p) => p.material_id === id).map((p) => text.aiPage(p.page)).join(", ");
    const title = materials.find((m) => m.materialId === id)?.title;
    return title === undefined ? list : `${title} · ${list}`;
  });
  return text.aiCited(parts.join(" / "));
}
