// 요청으로 받은 번호(시험·응시·소문항·답안 칸 등) 검사. core 파일들이 같이 쓴다.
// 순수 함수 (server-only·next/*·"@/" 경로 금지).

/** 1 이상의 안전한 정수인지. 요청 값은 unknown으로 받으므로 타입도 본다. */
export const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
