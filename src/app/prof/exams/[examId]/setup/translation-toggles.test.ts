// 문항 번역의 언어 토글: 기본값, 고른 언어, [번역 만들기]를 누를 수 있는지. 토글은 시험이 내놓는 응시 외국어(offered)만 켤 수 있다.
import { describe, expect, it } from "vitest";

import type { ForeignLanguage } from "@/lib/languages";

import { canTranslate, chosenLanguages, defaultToggles, effectiveToggles } from "./translation-toggles";

const BOTH: ForeignLanguage[] = ["en", "zh"];

describe("언어 토글", () => {
  it("기본값은 빠진 번역이 있는 언어만 켠다", () => {
    expect(defaultToggles({ en: 3, zh: 0 }, BOTH)).toEqual({ en: true, zh: false });
    expect(defaultToggles({ en: 0, zh: 7 }, BOTH)).toEqual({ en: false, zh: true });
    expect(defaultToggles({ en: 2, zh: 2 }, BOTH)).toEqual({ en: true, zh: true });
  });

  it("다 있으면 둘 다 끈다", () => {
    expect(defaultToggles({ en: 0, zh: 0 }, BOTH)).toEqual({ en: false, zh: false });
  });

  it("시험이 내놓지 않는 언어는 빠진 번역이 있어도 끈다", () => {
    expect(defaultToggles({ en: 3, zh: 7 }, ["en"])).toEqual({ en: true, zh: false });
    expect(defaultToggles({ en: 3, zh: 7 }, [])).toEqual({ en: false, zh: false });
  });

  it("교수가 바꾼 토글은 그대로 두고, 안 바꾼 토글은 빠진 개수를 따라간다 (번역 뒤 다시 그려질 때)", () => {
    expect(effectiveToggles({ en: 0, zh: 7 }, BOTH, {})).toEqual({ en: false, zh: true });
    expect(effectiveToggles({ en: 0, zh: 7 }, BOTH, { zh: false })).toEqual({ en: false, zh: false });
    expect(effectiveToggles({ en: 0, zh: 0 }, BOTH, { en: true })).toEqual({ en: true, zh: false });
  });

  it("내놓지 않는 언어는 바꿔 둔 값이 남아 있어도 끈다 (응시 언어에서 끈 뒤)", () => {
    expect(effectiveToggles({ en: 3, zh: 7 }, ["zh"], { en: true })).toEqual({ en: false, zh: true });
  });

  it("켠 언어를 영어·중국어 순서로 돌려준다", () => {
    expect(chosenLanguages({ en: true, zh: true })).toEqual(["en", "zh"]);
    expect(chosenLanguages({ en: false, zh: true })).toEqual(["zh"]);
    expect(chosenLanguages({ en: false, zh: false })).toEqual([]);
  });

  it("둘 다 끄거나 옮기는 중이면 [번역 만들기]를 누를 수 없다", () => {
    expect(canTranslate({ en: false, zh: false }, false)).toBe(false);
    expect(canTranslate({ en: true, zh: false }, true)).toBe(false);
    expect(canTranslate({ en: false, zh: true }, false)).toBe(true);
  });
});
