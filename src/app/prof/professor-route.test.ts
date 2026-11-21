import { afterEach, describe, expect, it, vi } from "vitest";

import { ProfessorAuthError } from "@/lib/professor/read/auth";

import { professorRoute } from "./professor-route";

const request = (origin: string | null) =>
  new Request("http://exam.test/prof/x", { method: "POST", headers: origin ? { origin, host: "exam.test" } : { host: "exam.test" } });

const opts = (handle: () => Promise<Response>) => ({
  logLabel: "x failed",
  handle,
  forbidden: () => new Response("forbidden", { status: 403 }),
  unauthorized: () => new Response("unauthorized", { status: 401 }),
  failed: () => new Response("failed", { status: 500 }),
});

afterEach(() => vi.restoreAllMocks());

describe("교수 route 공통 뼈대", () => {
  it("다른 사이트(또는 Origin 없음) 요청은 forbidden 응답이고 처리하지 않는다", async () => {
    const handle = vi.fn(async () => new Response("ok"));
    for (const origin of ["http://evil.test", null]) {
      const res = await professorRoute(request(origin), opts(handle));
      expect(res.status).toBe(403);
      expect(await res.text()).toBe("forbidden");
    }
    expect(handle).not.toHaveBeenCalled();
  });

  it("처리가 돌려준 Response를 그대로 보낸다", async () => {
    const res = await professorRoute(request("http://exam.test"), opts(async () => new Response(null, { status: 204 })));
    expect(res.status).toBe(204);
  });

  it("교수 로그인 오류는 unauthorized 응답 (로그 없음)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await professorRoute(
      request("http://exam.test"),
      opts(async () => {
        throw new ProfessorAuthError("not_logged_in");
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("unauthorized");
    expect(log).not.toHaveBeenCalled();
  });

  it("예상 못 한 오류는 로그를 남기고 failed 응답", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error("boom");
    const res = await professorRoute(
      request("http://exam.test"),
      opts(async () => {
        throw err;
      }),
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("failed");
    expect(log).toHaveBeenCalledWith("x failed", err);
  });
});
