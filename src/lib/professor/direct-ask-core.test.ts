import { describe, expect, it } from "vitest";

import { directAskReasons, markDirectAskCore, writeDirectAskResultCore, type DirectAskRepo } from "./direct-ask-core";

function repo(attempt: Awaited<ReturnType<DirectAskRepo["findAttempt"]>>) {
  const rows = new Map<string, string | null>();
  const r: DirectAskRepo = {
    findAttempt: async () => attempt,
    insert: async (id, reason) => {
      const k = `${id}:${reason}`;
      if (rows.has(k)) return false;
      rows.set(k, null);
      return true;
    },
    setResult: async (id, reason, result) => {
      const k = `${id}:${reason}`;
      if (!rows.has(k) || rows.get(k) !== null) return false;
      rows.set(k, result);
      return true;
    },
  };
  return { r, rows };
}

describe("direct asks", () => {
  it("번역이 의심스러움은 외국어 응시에만", () => {
    expect(directAskReasons("ko")).toEqual(["followup_mismatch"]);
    expect(directAskReasons("zh")).toEqual(["followup_mismatch", "translation_doubt"]);
  });

  it("체크는 이유마다 한 번, 결과도 한 번", async () => {
    const { r, rows } = repo({ status: "completed", language: "ko" });
    expect(await markDirectAskCore({ attemptId: 1, reason: "followup_mismatch" }, r)).toEqual({ ok: true });
    expect(await markDirectAskCore({ attemptId: 1, reason: "followup_mismatch" }, r)).toEqual({ ok: false, reason: "conflict" });
    expect(await writeDirectAskResultCore({ attemptId: 1, reason: "followup_mismatch", result: "  면담함: 직접 설명 가능  " }, r)).toEqual({ ok: true });
    expect(rows.get("1:followup_mismatch")).toBe("면담함: 직접 설명 가능");
    expect(await writeDirectAskResultCore({ attemptId: 1, reason: "followup_mismatch", result: "또" }, r)).toEqual({ ok: false, reason: "conflict" });
  });

  it("체크 전 결과, 빈 결과, 여러 줄, 한국어 응시의 번역 이유, 끝나지 않은 응시는 받지 않는다", async () => {
    const { r } = repo({ status: "completed", language: "ko" });
    expect(await writeDirectAskResultCore({ attemptId: 1, reason: "followup_mismatch", result: "x" }, r)).toEqual({ ok: false, reason: "conflict" });
    expect(await writeDirectAskResultCore({ attemptId: 1, reason: "followup_mismatch", result: "  " }, r)).toEqual({ ok: false, reason: "invalid" });
    expect(await writeDirectAskResultCore({ attemptId: 1, reason: "followup_mismatch", result: "a\nb" }, r)).toEqual({ ok: false, reason: "invalid" });
    expect(await markDirectAskCore({ attemptId: 1, reason: "translation_doubt" }, r)).toEqual({ ok: false, reason: "invalid" });
    expect(await markDirectAskCore({ attemptId: 1, reason: "other" }, r)).toEqual({ ok: false, reason: "invalid" });
    const open = repo({ status: "followup", language: "ko" });
    expect(await markDirectAskCore({ attemptId: 1, reason: "followup_mismatch" }, open.r)).toEqual({ ok: false, reason: "conflict" });
    const none = repo(null);
    expect(await markDirectAskCore({ attemptId: 1, reason: "followup_mismatch" }, none.r)).toEqual({ ok: false, reason: "not_found" });
  });
});
