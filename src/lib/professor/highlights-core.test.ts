import { describe, expect, it } from "vitest";

import { excludeHighlightsCore, type ExcludeRepo } from "./highlights-core";

describe("excludeHighlightsCore", () => {
  type Found = Awaited<ReturnType<ExcludeRepo["findAttempt"]>>;
  const found = (over: Partial<NonNullable<Found>> = {}): Found => ({ examStatus: "grading", attemptStatus: "completed", excluded: false, opened: false, ...over });
  function excludeRepo(attempt: Found, wrote = true) {
    const calls: string[] = [];
    const repo: ExcludeRepo = {
      async findAttempt(attemptId) {
        calls.push(`find ${attemptId}`);
        return attempt;
      },
      async exclude(attemptId) {
        calls.push(`exclude ${attemptId}`);
        return wrote;
      },
    };
    return { repo, calls };
  }

  it("채점 중, 응시 완료, 답안지를 열기 전이면 뺀 시각을 적는다", async () => {
    const { repo, calls } = excludeRepo(found());
    expect(await excludeHighlightsCore({ attemptId: 5 }, repo)).toEqual({ ok: true });
    expect(calls).toEqual(["find 5", "exclude 5"]);
  });

  it("채점 중이 아니거나, 응시가 완료가 아니거나, 이미 뺐거나, 답안지를 열었으면 conflict (적지 않는다)", async () => {
    for (const attempt of [found({ examStatus: "open" }), found({ examStatus: "graded" }), found({ attemptStatus: "followup" }), found({ excluded: true }), found({ opened: true })]) {
      const { repo, calls } = excludeRepo(attempt);
      expect(await excludeHighlightsCore({ attemptId: 5 }, repo)).toEqual({ ok: false, reason: "conflict" });
      expect(calls).toEqual(["find 5"]);
    }
  });

  it("안 보이면 not_found, 번호가 이상하면 invalid, 그사이 다른 요청이 먼저 적었으면 conflict", async () => {
    expect(await excludeHighlightsCore({ attemptId: 5 }, excludeRepo(null).repo)).toEqual({ ok: false, reason: "not_found" });
    const { repo, calls } = excludeRepo(found());
    expect(await excludeHighlightsCore({ attemptId: "5" }, repo)).toEqual({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
    expect(await excludeHighlightsCore({ attemptId: 5 }, excludeRepo(found(), false).repo)).toEqual({ ok: false, reason: "conflict" });
  });
});
