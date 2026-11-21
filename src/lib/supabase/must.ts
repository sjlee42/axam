// Supabase 응답 풀기. 교수 읽기(professor/read/*)와 쓰기(professor/write/*)가 같이 쓴다.
// server-only·next에 기대지 않는다 (DB를 직접 부르지 않고 받은 응답만 푼다).

/** Supabase 응답 (성공이면 error가 null, 실패면 data가 null). Storage 응답도 같은 꼴이다. */
type DbResult = { data: unknown; error: { message: string } | null };
/** 성공 쪽의 data 타입 (maybeSingle이면 null을 포함한다). */
type OkData<R> = R extends { error: null; data: infer T } ? T : never;

/** 실패면 예외를 그대로 던지고(toError를 주면 바꿔서), 성공이면 data를 돌려준다. */
export function must<R extends DbResult>(result: R, toError?: (error: { message: string }) => Error): OkData<R> {
  if (result.error) throw toError ? toError(result.error) : result.error;
  return result.data as OkData<R>;
}
