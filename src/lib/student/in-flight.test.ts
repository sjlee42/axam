import { describe, expect, it } from "vitest";

import { dedupeInFlight } from "./in-flight";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("같은 응시의 일 하나만 돌리기", () => {
  it("돌고 있는 동안 같은 key로 부르면 새로 시작하지 않고 같은 결과를 기다린다", async () => {
    const running = new Map<number, Promise<string>>();
    const d = deferred<string>();
    let started = 0;
    const start = () => {
      started += 1;
      return d.promise;
    };
    const a = dedupeInFlight(running, 1, start);
    const b = dedupeInFlight(running, 1, start);
    expect(a).toBe(b);
    d.resolve("ok");
    expect(await b).toBe("ok");
    expect(started).toBe(1);
  });

  it("다른 key는 따로 돈다", () => {
    const running = new Map<number, Promise<string>>();
    dedupeInFlight(running, 1, () => new Promise(() => {}));
    dedupeInFlight(running, 2, () => new Promise(() => {}));
    expect(running.size).toBe(2);
  });

  it("끝나면 지워서 다음 부름은 새로 시작한다 (성공)", async () => {
    const running = new Map<number, Promise<number>>();
    await dedupeInFlight(running, 1, async () => 1);
    expect(running.has(1)).toBe(false);
    expect(await dedupeInFlight(running, 1, async () => 2)).toBe(2);
  });

  it("실패해도 지우고, 기다리던 쪽은 모두 같은 실패를 받는다", async () => {
    const running = new Map<number, Promise<number>>();
    const d = deferred<number>();
    const a = dedupeInFlight(running, 1, () => d.promise);
    const b = dedupeInFlight(running, 1, () => d.promise);
    d.reject(new Error("AI 장애"));
    await expect(a).rejects.toThrow("AI 장애");
    await expect(b).rejects.toThrow("AI 장애");
    expect(running.has(1)).toBe(false);
  });
});
