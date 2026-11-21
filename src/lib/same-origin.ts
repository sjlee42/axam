/** Origin이 이 서버인지 (학생·교수 route의 다른 사이트 요청 막기). 없거나 "null"(샌드박스 iframe 등)처럼 주소가 아니면 아니다. */
export function sameOrigin(origin: string | null, host: string | null): boolean {
  if (origin === null || host === null) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
