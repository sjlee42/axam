import "server-only";

import type { ExamStatus } from "../../db-enums";
import { must } from "../../supabase/must";
import type { Professor } from "../read/auth";

// 교수 쓰기 (서버 열쇠를 쓰는 두 곳 중 하나, 서버 규칙 5). 기능마다 write/<기능>.ts 한 파일, 짝이 되는 판단은 ../<기능>-core.ts.
// 순서는 늘 같다 (서버 규칙 4): requireProfessor() → 대상 줄이 교수의 로그인 정보로 보이는지 확인 → 보이면 서버 열쇠로 쓴다.
// 보이지 않으면 'not_found'로 돌려준다 (다른 교수의 시험인지 없는 줄인지 구분해 알려 주지 않는다).
// 상태는 change_exam_status·change_attempt_status로만 바꾼다 (서버 규칙 8).
//
// 이 파일은 write/*가 같이 쓰는 작은 도우미다: 시험 상태 읽기, 작업 기록 끝 시각. DB 응답 풀기(must)는 supabase/must.ts, DB 예외 판별은 db-errors.ts.

/** 시험 상태. 교수의 로그인 정보로 읽으므로 RLS가 자기 시험만 보여 준다 (남의 시험·없는 시험이면 null). */
export async function findVisibleExam(db: Professor["client"], examId: number): Promise<{ status: ExamStatus } | null> {
  return must(await db.from("exams").select("status").eq("id", examId).maybeSingle());
}

/** 작업 기록의 끝 시각. 시작 시각은 DB 시각이라, 서버 시계가 조금 늦어도 끝이 시작보다 앞서지 않게 지금과 시작 중 늦은 쪽. */
export function endedAtNotBefore(startedAt: string): string {
  return new Date(Math.max(Date.now(), new Date(startedAt).getTime())).toISOString();
}
