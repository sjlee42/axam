// 강의자료를 AI에 주는 글자 블록 (약속_강의자료글자 2절). 자료는 PDF가 아니라 옮겨 둔 쪽 글자(material_pages.body)로 준다.
// 시험 AI(judge), 개념어 대응표(extractGlossary), 누수 점검 요청 만들기(scripts/leak-check/generate.ts),
// 3단 비교 기준선(scripts/exam_ai_eval.ts)이 이 함수 하나를 같이 쓴다. 따로 그리면 테스트와 점검이 다른 시험 AI를 잰다.
// server-only·next/*·"@/" 경로를 쓰지 않는다 (Node 스크립트도 불러 쓴다).

import { guardTags } from "./common";

/** pdf → "page"(쪽), md·html → "section"(절). */
export type MaterialUnit = "page" | "section";

/**
 * 강의자료 하나. pages는 page 오름차순, 1..n 끊김 없음 (빈 쪽은 body ""). 쪽 수 = pages.length.
 * 아직 옮기지 않은 쪽(body null)이 있는 자료는 여기까지 오지 않는다 (읽는 쪽이 실패로 처리한다).
 */
export type MaterialDoc = {
  materialId: number;
  /** 확장자 뗀 이름. 그릴 때 " < > 줄바꿈을 지운다. */
  title: string;
  unit: MaterialUnit;
  pages: { page: number; body: string }[];
};

/** 이 블록이 쓰는 표시. 부르는 쪽의 TAGS에도 넣어 학생 글이 자료를 흉내 내지 못하게 한다. */
export const MATERIAL_TAGS = ["근거_자료", "자료", "쪽"] as const;

const UNIT_NAME: Record<MaterialUnit, string> = { page: "쪽", section: "절" };

/**
 * 자료 전부를 글자 블록 하나로 그린다:
 *   <근거_자료><자료 material_id="3" 이름="…" 단위="쪽"><쪽 번호="1">…</쪽></자료></근거_자료>
 * 순서는 (materialId, page)로 고정한다 (같은 시험이면 늘 같은 글 → 캐시가 맞는다).
 * tags에는 그 호출이 쓰는 표시 전부(MATERIAL_TAGS 포함)를 넘긴다. 쪽 글자에 </쪽>이나 </학생_질문> 같은 글이 있어도 빠져나가지 못한다.
 */
export function renderMaterials(materials: MaterialDoc[], tags: readonly string[]): string {
  const docs = [...materials].sort((a, b) => a.materialId - b.materialId);
  const lines = ["<근거_자료>"];
  for (const m of docs) {
    lines.push(`<자료 material_id="${m.materialId}" 이름="${cleanTitle(m.title)}" 단위="${UNIT_NAME[m.unit]}">`);
    for (const p of [...m.pages].sort((a, b) => a.page - b.page)) {
      lines.push(`<쪽 번호="${p.page}">`, guardTags(p.body, tags), "</쪽>");
    }
    lines.push("</자료>");
  }
  lines.push("</근거_자료>");
  return lines.join("\n");
}

/** 속성 값에 넣을 이름: 따옴표·꺾쇠는 지우고 줄바꿈은 빈칸으로 (속성을 빠져나가지 못하게). */
function cleanTitle(title: string): string {
  return title
    .replace(/["<>]/g, "")
    .replace(/[\r\n\u2028\u2029]+/g, " ")
    .trim();
}
