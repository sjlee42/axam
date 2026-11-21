// 저장된 개념어 대응표(exam_glossaries.terms)와 답안별 개념어 짝(translation_terms)을 읽는 순수 함수.
// 쓰는 곳: 문항 번역(professor/translation-core), 답안 번역(translation/attempt-repo), 메모 번역(student/exam), 설정 화면 보기(professor/read/setup).
// server-only·next/*·"@/" 경로를 쓰지 않는다.
import type { GlossaryRow } from "./exam-ai/translate-glossary";

/** exam_glossaries.terms(jsonb)를 표 줄로. 모양이 맞지 않는 줄은 버린다 (번역 지시문에 들어가므로 빈 한국어 칸은 넣지 않는다). */
export function parseGlossary(json: unknown): GlossaryRow[] {
  if (!Array.isArray(json)) return [];
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return json.flatMap((t): GlossaryRow[] => {
    if (!t || typeof t !== "object") return [];
    const o = t as Record<string, unknown>;
    const ko = str(o.ko);
    if (!ko) return [];
    return [
      {
        ko,
        koVariants: Array.isArray(o.koVariants) ? o.koVariants.flatMap((v) => (str(v) ? [str(v)!] : [])) : [],
        en: str(o.en),
        zh: str(o.zh),
        enFromMaterial: o.enFromMaterial === true,
        page: typeof o.page === "number" && Number.isInteger(o.page) && o.page >= 1 ? o.page : null,
      },
    ];
  });
}

export type TermPair = { source: string; ko: string };

/** 개념어 짝을 한 번씩만, 들어온 순서대로. 학생이 쓴 말은 대소문자를 가리지 않는다 (translate-answer.ts가 한 칸 안에서 거르는 기준과 같다). */
export function uniqueTerms(rows: readonly TermPair[]): TermPair[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = `${r.source.toLowerCase()}\u0000${r.ko}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
