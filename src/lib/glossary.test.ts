import { describe, expect, it } from "vitest";

import { parseGlossary, uniqueTerms } from "./glossary";

describe("parseGlossary", () => {
  it("저장한 모양 그대로 읽고, 모양이 틀린 줄과 빈 한국어 칸은 버린다", () => {
    const stored = [
      { ko: " 수단성 ", koVariants: ["도구성", "", 3], en: "instrumentality", zh: "工具性", enFromMaterial: true, page: 12 },
      { ko: "", en: "x" },
      "줄 아님",
      { ko: "기대", en: "", zh: null, enFromMaterial: "true", page: 0 },
    ];
    expect(parseGlossary(stored)).toEqual([
      { ko: "수단성", koVariants: ["도구성"], en: "instrumentality", zh: "工具性", enFromMaterial: true, page: 12 },
      { ko: "기대", koVariants: [], en: null, zh: null, enFromMaterial: false, page: null },
    ]);
  });
  it("배열이 아니면 빈 표", () => {
    expect(parseGlossary({ terms: [] })).toEqual([]);
    expect(parseGlossary(null)).toEqual([]);
  });
});

describe("uniqueTerms", () => {
  it("학생이 쓴 말은 대소문자를 가리지 않고 한 번씩, 처음 나온 것을 남긴다", () => {
    expect(
      uniqueTerms([
        { source: "Instrumentality", ko: "수단성" },
        { source: "instrumentality", ko: "수단성" },
        { source: "instrumentality", ko: "도구성" },
      ]),
    ).toEqual([
      { source: "Instrumentality", ko: "수단성" },
      { source: "instrumentality", ko: "도구성" },
    ]);
  });
});
