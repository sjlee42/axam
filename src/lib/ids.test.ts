import { describe, expect, it } from "vitest";

import { isPositiveInt } from "./ids";

describe("isPositiveInt", () => {
  it("1 이상의 안전한 정수만 받는다", () => {
    expect([1, 42, Number.MAX_SAFE_INTEGER].every(isPositiveInt)).toBe(true);
    expect([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, "1", null, undefined].some(isPositiveInt)).toBe(false);
  });
});
