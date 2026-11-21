/**
 * 같은 key의 일이 돌고 있으면 새로 시작하지 않고 그 결과를 같이 기다린다. 끝나면(성공·실패 모두) 지워서 다음 부름은 새로 시작한다.
 * 결과를 남겨 두는 캐시가 아니다 (강의자료 캐시는 성공한 읽기를 남기므로 따로 둔다).
 */
export function dedupeInFlight<K, V>(running: Map<K, Promise<V>>, key: K, start: () => Promise<V>): Promise<V> {
  const existing = running.get(key);
  if (existing) return existing;
  const p = start().finally(() => running.delete(key));
  running.set(key, p);
  return p;
}
