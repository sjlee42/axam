import "server-only";

import type { Database } from "../../supabase/database.types";
import type { Professor } from "../read";

type ExamStatus = Database["public"]["Enums"]["exam_status"];

// 교수 쓰기 (서버 열쇠를 쓰는 두 곳 중 하나, 서버 규칙 5). 기능마다 write/<기능>.ts 한 파일, 짝이 되는 판단은 ../<기능>-core.ts.
// 순서는 늘 같다 (서버 규칙 4): requireProfessor() → 대상 줄이 교수의 로그인 정보로 보이는지 확인 → 보이면 서버 열쇠로 쓴다.
// 보이지 않으면 'not_found'로 돌려준다 (다른 교수의 시험인지 없는 줄인지 구분해 알려 주지 않는다).
// 상태는 change_exam_status·change_attempt_status로만 바꾼다 (서버 규칙 8).
//
// 이 파일은 write/*가 같이 쓰는 작은 도우미다: DB 응답 풀기, 시험 상태 읽기, DB 예외 판별.

/** Supabase 응답 (성공이면 error가 null, 실패면 data가 null). Storage 응답도 같은 꼴이다. */
type DbResult = { data: unknown; error: { message: string } | null };
/** 성공 쪽의 data 타입 (maybeSingle이면 null을 포함한다). */
type OkData<R> = R extends { error: null; data: infer T } ? T : never;

/** 실패면 예외를 그대로 던지고(toError를 주면 바꿔서), 성공이면 data를 돌려준다. */
export function must<R extends DbResult>(result: R, toError?: (error: { message: string }) => Error): OkData<R> {
  if (result.error) throw toError ? toError(result.error) : result.error;
  return result.data as OkData<R>;
}

/** 시험 상태. 교수의 로그인 정보로 읽으므로 RLS가 자기 시험만 보여 준다 (남의 시험·없는 시험이면 null). */
export async function findVisibleExam(db: Professor["client"], examId: number): Promise<{ status: ExamStatus } | null> {
  return must(await db.from("exams").select("status").eq("id", examId).maybeSingle());
}

/** 작업 기록의 끝 시각. 시작 시각은 DB 시각이라, 서버 시계가 조금 늦어도 끝이 시작보다 앞서지 않게 지금과 시작 중 늦은 쪽. */
export function endedAtNotBefore(startedAt: string): string {
  return new Date(Math.max(Date.now(), new Date(startedAt).getTime())).toISOString();
}

// ── DB 예외 판별 (마이그레이션이 내는 예외 글·코드) ──

/** 준비 완료 뒤 시험 내용을 쓰려 하면 잠금 트리거(lock_exam_content)가 내는 예외 글. */
const EXAM_CONTENT_LOCKED = "exam content is locked";
export const isContentLocked = (e: { message: string }) => e.message.includes(EXAM_CONTENT_LOCKED);

/** 유일 규칙 위반 SQLSTATE. */
export const UNIQUE_VIOLATION = "23505";
export const isExamCodeTaken = (e: { code?: string; message: string }) => e.code === UNIQUE_VIOLATION && e.message.includes("exams_exam_code_key");

/** time_extensions_check 트리거가 거절할 때 내는 SQLSTATE (마이그레이션 time_extension_guard). */
export const TIME_EXTENSION_REFUSED = "AX001";

/** change_exam_status가 글자 없는 자료 때문에 막을 때 예외 글에 넣는 낱말 (마이그레이션 material_text). */
export const MATERIALS_NOT_CONVERTED = "materials_not_converted";
