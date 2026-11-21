// 번역 함수 (구현순서 B-6·B-7, FRD 10절). 지시문은 translate-prompt.ts. 함수는 translate-content.ts(문항 번역·범위 안내),
// translate-answer.ts(답안 번역·역번역·뜻 달라짐 판정), translate-glossary.ts(개념어 대응표). 이 파일은 그 셋이 같이 쓰는 것이다.
// 앱(문항 번역, 답안 번역, 번역 확인)과 견본 스크립트(scripts/translate_eval.ts)가 이 함수를 그대로 쓴다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다. DB는 모른다.
//
// 언제 무엇을 부르나 (앱이 넘길 입력과 받을 출력은 각 함수의 Input·Result 타입이다)
//   [최종 완료] 때, 시험마다
//     extractGlossary      근거 자료(쪽 글자) → 개념어 대응표. 한 번 뽑아 exam_glossaries에 두고 아래 함수들에 넘긴다 (professor/translation-core).
//     translateContent     제시문·발문·범위 안내·공통 확인 질문 → 영어 한 번, 중국어 한 번. content_translations.body가 된다.
//   확인 질문이 끝난 뒤, 외국어 응시의 답안 칸마다 (답안 문장과 확인 답변 문장을 따로 부른다)
//     translateSentences   문장 번호마다 한국어 번역문 → sentence_translations.body
//     backTranslate        그 한국어 번역문만 넘겨 응시 언어로 되돌린다 (원문은 넘기지 않는다)
//     checkMeaning         원문·번역·역번역 → 뜻이 달라진 문장 번호. 그 문장만 translation_checks 한 줄(back_translation = 역번역)
//   학생이 뜻 메모를 남긴 뒤
//     translateSentences   메모를 문장 하나(position 1)로 넘긴다 → translation_checks.memo_ko
//   교수가 [다시 번역]을 누르면
//     translateSentences   같은 문장 목록 + retranslate(다시 옮길 번호, 앞 번역) → sentence_translations에 한 줄 더
//
// 약속
//   * 문장 번호(position)는 넘긴 그대로 돌아온다. 빠지거나 겹치거나 없는 번호가 오면 통째로 실패로 돌려준다 (반만 맞는 번역을 저장하지 않는다).
//   * 원문을 고치는 함수는 없다. 번역문은 늘 따로 저장한다 (FRD 10절).
//   * 한국어 응시는 이 함수들을 부르지 않는다.

import type { AiFailure } from "../ai/claude";
import type { ForeignLanguage } from "../languages";
import { guardTags, type CallFn } from "./common";
import { MATERIAL_TAGS } from "./materials";

export type TranslateDeps = { call: CallFn };
export type Failed = { outcome: "failed"; failure: AiFailure };

/** 개념어 대응표의 한 줄. 번역어가 없는 언어는 null. */
export type GlossaryTerm = { ko: string; en: string | null; zh: string | null };

/**
 * 옮길 언어·원문 언어 이름. common.ts의 LANGUAGE_NAME("中文")과 일부러 다르다: 번역은 옮길 글자까지 정해야 하므로
 * 간체로 쓰라고 적는다 (그 밖의 용도는 응시 언어를 알리기만 한다).
 */
export const TRANSLATION_LANGUAGE_NAME: Record<ForeignLanguage, string> = { en: "English", zh: "中文 (简体)" };

/** 대응표를 "한국어 = 번역어" 줄로. 그 언어의 번역어가 없는 줄은 뺀다. */
export function glossaryBlock(glossary: GlossaryTerm[], language: ForeignLanguage): string {
  const lines = glossary.flatMap((g) => (g[language] ? [`${guard(g.ko)} = ${guard(g[language]!)}`] : []));
  return ["<개념어_대응표>", ...(lines.length ? lines : ["없음"]), "</개념어_대응표>"].join("\n");
}

/** 학생 글·번역문이 감싸는 표시. translate-*.ts 함수들이 쓰는 표시 전부다. */
export const TAGS = [
  "옮길_언어",
  "원문_언어",
  "개념어_대응표",
  "항목",
  "글",
  "제시문",
  "발문",
  "문장",
  "다시_옮길_번호",
  "다른_번역",
  "한국어_문장",
  "원문",
  "한국어_번역",
  "역번역",
  "시험_문항",
  ...MATERIAL_TAGS,
] as const;

/** 학생 글·번역문이 감싸는 표시를 흉내 내 빠져나가지 못하게 한다. */
export const guard = (text: string) => guardTags(text, TAGS);

export function dedupe<T>(rows: T[], keyOf: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = keyOf(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const numberedArray = (field: string) => ({
  type: "array",
  items: {
    type: "object",
    properties: { position: { type: "integer" }, [field]: { type: "string" } },
    required: ["position", field],
    additionalProperties: false,
  },
});

export const numberedSchema = (list: string, field: string) => ({
  type: "object",
  properties: { [list]: numberedArray(field) },
  required: [list],
  additionalProperties: false,
});

/** 번호마다 글 하나: 넘긴 번호 전부가 한 번씩, 빈 글 없이 와야 한다. 아니면 null. */
export function readNumbered(value: Record<string, unknown>, list: string, field: string, positions: number[]): Map<number, string> | null {
  const rows = value[list];
  if (!Array.isArray(rows)) return null;
  const want = new Set(positions);
  const got = new Map<number, string>();
  for (const r of rows as unknown[]) {
    const o = r as Record<string, unknown> | null;
    if (!o || typeof o.position !== "number" || !want.has(o.position) || got.has(o.position)) return null;
    const text = o[field];
    if (typeof text !== "string" || !text.trim()) return null;
    got.set(o.position, text.trim());
  }
  return got.size === want.size ? got : null;
}
