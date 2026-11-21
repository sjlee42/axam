import { afterEach, describe, expect, it, vi } from "vitest";

import { postJson } from "./post-json";

afterEach(() => vi.unstubAllGlobals());

describe("학생 route POST", () => {
  it("POST로 보내고 JSON 본문을 돌려준다", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await postJson("/exam/x", { body: "{}" })).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("/exam/x", { body: "{}", method: "POST" });
  });

  it("네트워크 실패는 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    expect(await postJson("/exam/x")).toBeNull();
  });

  it("JSON이 아닌 본문(서버 오류 페이지 등)도 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 504 })));
    expect(await postJson("/exam/x")).toBeNull();
  });
});
