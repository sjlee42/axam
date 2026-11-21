/** 학생 route에 POST하고 JSON 본문을 읽는다. 네트워크·본문 읽기 실패는 null (부르는 쪽이 다시 시도하거나 대신할 답을 정한다). */
export async function postJson<R>(url: string, init: Omit<RequestInit, "method"> = {}): Promise<R | null> {
  try {
    const res = await fetch(url, { ...init, method: "POST" });
    return (await res.json()) as R;
  } catch {
    return null;
  }
}
