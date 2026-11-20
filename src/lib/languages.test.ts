import { describe, expect, it } from "vitest";

import { isForeignLanguage } from "./languages";

describe("isForeignLanguage", () => {
  it("영어·중국어만 외국어 응시다 (고르기 전 null은 아니다)", () => {
    expect([isForeignLanguage("en"), isForeignLanguage("zh"), isForeignLanguage("ko"), isForeignLanguage(null)]).toEqual([true, true, false, false]);
  });
});
