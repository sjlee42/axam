// "쌓기만 하는 표에서 id가 가장 큰 줄 = 지금 값" 고르기 (데이터구조: 점수·판정·번역은 다시 하면 줄을 더 쌓고 가장 최근 줄을 쓴다).
// 순수 함수 (server-only·next/*·"@/" 경로 금지): 앱과 스크립트가 같이 쓴다. 같은 계산을 곳곳에 두지 않으려고 하나로 모았다.

/** id가 가장 큰 줄. 없으면 undefined. */
export function latestById<T extends { id: number }>(rows: readonly T[]): T | undefined {
  let out: T | undefined;
  for (const r of rows) if (out === undefined || r.id > out.id) out = r;
  return out;
}

/** 열쇠마다 id가 가장 큰 줄. */
export function latestByKey<T extends { id: number }, K>(rows: readonly T[], key: (row: T) => K): Map<K, T> {
  const out = new Map<K, T>();
  for (const r of rows) {
    const k = key(r);
    const have = out.get(k);
    if (have === undefined || r.id > have.id) out.set(k, r);
  }
  return out;
}
