// 번역이 필요한 응시 언어. 순수 파일 (server-only·next/*·"@/" 경로 금지): 앱·클라이언트 화면·스크립트가 같이 쓴다.
import type { ExamLanguage } from "./db-enums";

export type ForeignLanguage = Exclude<ExamLanguage, "ko">;

/** 문항 번역·답안 번역을 만드는 언어 (영어·중국어). */
export const FOREIGN_LANGUAGES: readonly ForeignLanguage[] = ["en", "zh"];

/** exams.foreign_languages(DB 검사로 en·zh만 들어 있다)를 영어·중국어 순서의 외국어 목록으로. */
export function foreignLanguagesFromDb(value: readonly string[]): ForeignLanguage[] {
  return FOREIGN_LANGUAGES.filter((l) => value.includes(l));
}

/** 외국어 응시인지 (언어를 고르기 전이면 아니다). */
export function isForeignLanguage(language: ExamLanguage | null): language is ForeignLanguage {
  return (FOREIGN_LANGUAGES as readonly (ExamLanguage | null)[]).includes(language);
}
