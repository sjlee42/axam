// 시험ID (exams.exam_code). 교수가 시험을 만들 때 정하고, 학생이 입장할 때 친다.
// 글자·숫자·'-' 4~20자. 대소문자를 가리지 않고 시험마다 하나다 (DB: lower(exam_code) unique, 형식 check).
// 순수 함수 (server-only·next/*·"@/" 경로 금지).

export const EXAM_CODE_LIMITS = { min: 4, max: 20 } as const;
const PATTERN = /^[A-Za-z0-9-]{4,20}$/;

/** 앞뒤 공백을 지우고 형식이 맞으면 그 값, 아니면 null. 대소문자는 그대로 둔다 (찾을 때 가리지 않는다). */
export function parseExamCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim();
  return PATTERN.test(code) ? code : null;
}
