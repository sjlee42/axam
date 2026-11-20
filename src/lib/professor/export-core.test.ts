import { describe, expect, it } from "vitest";

import { scoresCsv } from "./export-core";

describe("scoresCsv", () => {
  const source: Parameters<typeof scoresCsv>[0] = {
    subquestions: [
      { subquestionId: 11, questionPosition: 1, position: 1 },
      { subquestionId: 12, questionPosition: 1, position: 2 },
    ],
    attempts: [
      { attemptId: 1, pseudonym: "S-AAA", status: "completed", statusLabel: "완료", highlightsOn: true, confidence: { before: 2, after: 4 }, scores: new Map([[11, 8.5], [12, 0.7]]) },
      { attemptId: 2, pseudonym: "S-BBB", status: "completed", statusLabel: "완료", highlightsOn: false, confidence: { before: 3, after: null }, scores: new Map([[11, 6]]) },
      { attemptId: 3, pseudonym: "=S-CCC", status: "issued", statusLabel: "입장 전", highlightsOn: null, confidence: { before: null, after: null }, scores: new Map() },
    ],
  };

  it("소문항 순 점수, 다 찬 응시만 합계, 배정·확신 칸. 학번·이름을 주지 않으면 그 칸이 없다", () => {
    const csv = scoresCsv(source);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "가명,응시 상태,하이라이트,확신 전,확신 후,1-1 점수,1-2 점수,합계",
      "S-AAA,완료,켬,2,4,8.5,0.7,9.2",
      "S-BBB,완료,끔,3,,6,,",
      "'=S-CCC,입장 전,,,,,,",
      "",
    ]);
  });

  it("채점 완료 뒤(학번·이름을 주면) 가명 옆에 학번·이름 칸. 대응표에 없는 응시는 빈칸", () => {
    const csv = scoresCsv(source, new Map([[1, { studentNo: "20260001", name: "김가천" }], [2, { studentNo: "20260002", name: "" }]]));
    expect(csv.slice(1).split("\r\n")).toEqual([
      "가명,학번,이름,응시 상태,하이라이트,확신 전,확신 후,1-1 점수,1-2 점수,합계",
      "S-AAA,20260001,김가천,완료,켬,2,4,8.5,0.7,9.2",
      "S-BBB,20260002,,완료,끔,3,,6,,",
      "'=S-CCC,,,입장 전,,,,,,",
      "",
    ]);
  });
});
