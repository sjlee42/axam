// 시험 AI 답의 인용 위치 표시. FRD 1절: 답변과 근거는 늘 "파일 이름 · 쪽 번호"를 가리킨다.
// PDF는 쪽, md·html은 절이다 (약속_강의자료글자 2절 MaterialUnit). 숫자는 PageRef.page 하나를 같이 쓴다.
// 자료 번호(자료 1·자료 2)를 응답마다 다시 매기면 같은 번호가 다른 파일을 가리킬 수 있어 이름을 쓴다.
import type { PageRef } from "@/lib/exam-ai/judge";
import type { MaterialUnit } from "@/lib/exam-ai/materials";

import type { t } from "./i18n";

export type CitedMaterial = { materialId: number; title: string; unit: MaterialUnit };

/** 위치 표시에 쓰는 글만 받는다 (교수 답안지도 같은 함수로 "파일 이름 · 쪽"을 만든다). */
type Text = Pick<ReturnType<typeof t>, "aiPage" | "aiSection" | "aiCited">;

/** 자료는 시험의 자료 순서대로, 위치는 인용한 순서대로. 목록에 없는 자료는 이름 없이 쪽으로만. */
export function citedLabel(pages: PageRef[], materials: CitedMaterial[], text: Text): string {
  const order = new Map(materials.map((m, i) => [m.materialId, i]));
  const ids = [...new Set(pages.map((p) => p.material_id))].sort(
    (a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || a - b,
  );
  const parts = ids.map((id) => {
    const material = materials.find((m) => m.materialId === id);
    const at = material?.unit === "section" ? text.aiSection : text.aiPage;
    const list = pages.filter((p) => p.material_id === id).map((p) => at(p.page)).join(", ");
    return material === undefined ? list : `${material.title} · ${list}`;
  });
  return text.aiCited(parts.join(" / "));
}
