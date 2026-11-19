import { describe, expect, it } from "vitest";

import { byPosition, countAnswered } from "./common";

describe("학생 모듈 공통 규칙", () => {
  it("답을 받은 질문(answered)만 센다. 거절·장애는 세지 않는다 (FRD 8절)", () => {
    expect(countAnswered([{ outcome: "answered" }, { outcome: "refused" }, { outcome: "failed" }, { outcome: "answered" }])).toBe(2);
    expect(countAnswered([])).toBe(0);
  });

  it("순서 값으로, 같으면 id 순 (데이터구조: 순서가 같으면 id 순)", () => {
    const rows = [
      { id: 3, position: 2 },
      { id: 9, position: 1 },
      { id: 4, position: 1 },
    ];
    expect([...rows].sort(byPosition).map((r) => r.id)).toEqual([4, 9, 3]);
  });
});
