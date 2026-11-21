// 시험이 내놓는 응시 외국어 (exams.foreign_languages, FRD 6절 "응시 언어 선택"·10절). next/*·server-only에 기대지 않는다.
//
// - 한국어는 늘 내놓는다. 영어·중국어는 교수가 켜고 끈다 (영어 학생만 있는 시험도 있다). 둘 다 끄면 한국어만 응시.
// - 바꿀 수 있는 때: 응시 열기 전(작성 중·점검 중·준비 완료). 응시가 열리면 학생의 응시 언어가 정해지므로 잠근다 (DB 트리거도 막는다).
// - 켠 언어가 쓰이는 곳: [번역 만들기](켠 언어만 옮김), [응시 열기](켠 언어의 번역만 요구), 학생 언어 고르기(한국어 + 켠 언어, 서버가 다시 확인).
import type { ExamStatus } from "../db-enums";
import { isPositiveInt } from "../ids";
import { FOREIGN_LANGUAGES, type ForeignLanguage } from "../languages";

const EDITABLE: readonly ExamStatus[] = ["draft", "checking", "ready"];

/** 응시 언어를 바꿀 수 있는 상태인가 (응시 열기 전). */
export const examLanguagesEditable = (status: ExamStatus): boolean => EDITABLE.includes(status);

/** 영어·중국어의 부분집합 (비어도 된다), 겹침 없이. 영어·중국어 순서로 정리해 돌려준다. 아니면 null. */
export function parseOfferedLanguages(value: unknown): ForeignLanguage[] | null {
  if (!Array.isArray(value)) return null;
  const known = FOREIGN_LANGUAGES as readonly unknown[];
  if (!value.every((v) => known.includes(v))) return null;
  if (new Set(value).size !== value.length) return null;
  return FOREIGN_LANGUAGES.filter((l) => value.includes(l));
}

export type ExamLanguagesRepo = {
  /** 교수의 로그인 정보로 보이는 시험. 안 보이면 null. */
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  /** foreign_languages를 바꾼다. 그사이 응시가 열려 DB 트리거가 막으면 "locked". */
  save(examId: number, languages: ForeignLanguage[]): Promise<"ok" | "locked">;
};

export type SetExamLanguagesResult = { ok: true; languages: ForeignLanguage[] } | { ok: false; reason: "invalid" | "not_found" | "locked" };

export async function setExamLanguagesCore(input: { examId: unknown; languages?: unknown }, repo: ExamLanguagesRepo): Promise<SetExamLanguagesResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  const languages = parseOfferedLanguages(input.languages);
  if (!languages) return { ok: false, reason: "invalid" };
  const exam = await repo.findExam(input.examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (!examLanguagesEditable(exam.status)) return { ok: false, reason: "locked" };
  if ((await repo.save(input.examId, languages)) === "locked") return { ok: false, reason: "locked" };
  return { ok: true, languages };
}
