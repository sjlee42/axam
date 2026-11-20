// 시험ID 형식 (교수가 새 시험에서 정하고, 학생이 입장할 때 친다)
import { describe, expect, it } from "vitest";

import { parseExamCode } from "./exam-code";

describe("parseExamCode", () => {
  it.each([["MGMT"], ["mgmt-2026"], ["A-1-b"], ["x".repeat(20)]])("%j는 받는다 (대소문자는 그대로)", (code) => {
    expect(parseExamCode(code)).toBe(code);
  });

  it("앞뒤 공백은 지운다", () => {
    expect(parseExamCode("  Mgmt-2026 ")).toBe("Mgmt-2026");
  });

  it.each([[""], ["abc"], ["x".repeat(21)], ["MGMT_2026"], ["MGMT 2026"], ["시험2026"], ["MGMT%"], [null], [2026]])("%j는 받지 않는다", (code) => {
    expect(parseExamCode(code)).toBeNull();
  });
});
