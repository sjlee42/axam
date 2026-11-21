import { afterEach, describe, expect, it, vi } from "vitest";

import { StudentSessionError } from "@/lib/student/session-core";

import { studentRoute } from "./student-route";

type Body = { ok: true; n: number } | { ok: false; reason: "wrong_stage" | "unavailable" | "no_session" };

const request = (origin: string | null) =>
  new Request("http://exam.test/exam/x", { method: "POST", headers: origin ? { origin, host: "exam.test" } : { host: "exam.test" } });

const opts = (handle: () => Promise<Body | Response>) => ({
  forbiddenReason: "wrong_stage" as const,
  fallbackReason: "unavailable" as const,
  logLabel: "x failed",
  handle,
});

afterEach(() => vi.restoreAllMocks());

describe("학생 route 공통 뼈대", () => {
  it("다른 사이트(또는 Origin 없음) 요청은 403과 정한 이유를 돌려주고 처리하지 않는다", async () => {
    const handle = vi.fn(async (): Promise<Body> => ({ ok: true, n: 1 }));
    for (const origin of ["http://evil.test", null]) {
      const res = await studentRoute(request(origin), opts(handle));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ ok: false, reason: "wrong_stage" });
    }
    expect(handle).not.toHaveBeenCalled();
  });

  it("처리 결과 본문을 200으로 보낸다", async () => {
    const res = await studentRoute(request("http://exam.test"), opts(async () => ({ ok: true, n: 7 })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, n: 7 });
  });

  it("처리가 돌려준 Response는 상태 코드째 그대로 보낸다", async () => {
    const res = await studentRoute(request("http://exam.test"), opts(async () => Response.json({ ok: false, reason: "x" }, { status: 400 })));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, reason: "x" });
  });

  it("세션 오류는 그 이유로 바꾼다 (200)", async () => {
    const res = await studentRoute(
      request("http://exam.test"),
      opts(async () => {
        throw new StudentSessionError("replaced");
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, reason: "replaced" });
  });

  it("예상 못 한 오류는 로그를 남기고 대신할 이유를 돌려준다", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error("boom");
    const res = await studentRoute(
      request("http://exam.test"),
      opts(async () => {
        throw err;
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, reason: "unavailable" });
    expect(log).toHaveBeenCalledWith("x failed", err);
  });
});
