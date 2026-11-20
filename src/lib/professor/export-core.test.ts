import { describe, expect, it } from "vitest";

import { scoresCsv } from "./export-core";

describe("scoresCsv", () => {
  it("소문항 순 점수, 다 찬 응시만 합계, 배정·확신 칸", () => {
    const csv = scoresCsv({
      subquestions: [
        { subquestionId: 11, questionPosition: 1, position: 1 },
        { subquestionId: 12, questionPosition: 1, position: 2 },
      ],
      attempts: [
        { pseudonym: "S-AAA", status: "completed", statusLabel: "완료", highlightsOn: true, confidence: { before: 2, after: 4 }, scores: new Map([[11, 8.5], [12, 0.7]]) },
        { pseudonym: "S-BBB", status: "completed", statusLabel: "완료", highlightsOn: false, confidence: { before: 3, after: null }, scores: new Map([[11, 6]]) },
        { pseudonym: "=S-CCC", status: "issued", statusLabel: "입장 전", highlightsOn: null, confidence: { before: null, after: null }, scores: new Map() },
      ],
    });
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "가명,응시 상태,하이라이트,확신 전,확신 후,1-1 점수,1-2 점수,합계",
      "S-AAA,완료,켬,2,4,8.5,0.7,9.2",
      "S-BBB,완료,끔,3,,6,,",
      "'=S-CCC,입장 전,,,,,,",
      "",
    ]);
  });
});
