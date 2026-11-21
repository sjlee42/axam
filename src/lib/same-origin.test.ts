import { describe, expect, it } from "vitest";

import { sameOrigin } from "./same-origin";

describe("sameOrigin", () => {
  it("같은 호스트만 받는다", () => {
    expect(sameOrigin("http://localhost:3000", "localhost:3000")).toBe(true);
    expect(sameOrigin("https://evil.example", "localhost:3000")).toBe(false);
  });

  it('Origin이 없거나 "null"이거나 주소가 아니면 예외 없이 false', () => {
    expect(sameOrigin(null, "localhost:3000")).toBe(false);
    expect(sameOrigin("null", "localhost:3000")).toBe(false);
    expect(sameOrigin("not a url", "localhost:3000")).toBe(false);
    expect(sameOrigin("http://localhost:3000", null)).toBe(false);
  });
});
