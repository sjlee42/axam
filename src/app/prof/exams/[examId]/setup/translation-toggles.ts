// 문항 번역의 언어 토글 (content-translations.tsx). 교수가 이번에 옮길 언어를 고른다.
// 고를 수 있는 것은 시험이 내놓는 응시 외국어(offered, exams.foreign_languages)뿐이다. [응시 열기]는 그 언어의 번역이 다 있어야 된다.
import { FOREIGN_LANGUAGES, type ForeignLanguage } from "@/lib/languages";

export type LanguageToggles = Record<ForeignLanguage, boolean>;

/** 기본값: 내놓는 언어 가운데 빠진 번역이 있는 언어만 켠다 (다 있으면 끈다). */
export function defaultToggles(missing: Record<ForeignLanguage, number>, offered: readonly ForeignLanguage[]): LanguageToggles {
  return Object.fromEntries(FOREIGN_LANGUAGES.map((l) => [l, offered.includes(l) && missing[l] > 0])) as LanguageToggles;
}

/**
 * 화면에 보이는 토글: 교수가 바꾼 언어(overrides)는 그 값, 나머지는 기본값. 내놓지 않는 언어는 늘 끈다.
 * 번역 뒤 화면이 다시 그려지면 빠진 개수가 바뀌므로, 안 바꾼 토글은 새 기본값을 따라간다 (다 옮긴 언어는 꺼진다).
 */
export function effectiveToggles(
  missing: Record<ForeignLanguage, number>,
  offered: readonly ForeignLanguage[],
  overrides: Partial<LanguageToggles>,
): LanguageToggles {
  const base = defaultToggles(missing, offered);
  return Object.fromEntries(FOREIGN_LANGUAGES.map((l) => [l, offered.includes(l) && (overrides[l] ?? base[l])])) as LanguageToggles;
}

/** 켠 언어 (영어·중국어 순서). 서버 액션에 그대로 넘긴다. */
export function chosenLanguages(toggles: LanguageToggles): ForeignLanguage[] {
  return FOREIGN_LANGUAGES.filter((l) => toggles[l]);
}

/** 고른 언어가 있고 옮기는 중이 아니어야 [번역 만들기]를 누를 수 있다. */
export function canTranslate(toggles: LanguageToggles, pending: boolean): boolean {
  return !pending && chosenLanguages(toggles).length > 0;
}
