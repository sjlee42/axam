import { describe, expect, it } from "vitest";

import { parseLoginForm, resolveProfessor } from "./auth-core";

describe("resolveProfessor", () => {
  it("로그인 안 됨이면 not_logged_in", async () => {
    const r = await resolveProfessor({ getUserId: async () => null, findProfessor: async () => ({ name: "x" }) });
    expect(r).toEqual({ ok: false, problem: "not_logged_in" });
  });

  it("로그인은 됐지만 professors에 없으면 not_professor", async () => {
    const r = await resolveProfessor({ getUserId: async () => "u1", findProfessor: async () => null });
    expect(r).toEqual({ ok: false, problem: "not_professor" });
  });

  it("professors에 있으면 그 교수", async () => {
    const seen: string[] = [];
    const r = await resolveProfessor({
      getUserId: async () => "u1",
      findProfessor: async (id) => {
        seen.push(id);
        return { name: "테스트 교수" };
      },
    });
    expect(r).toEqual({ ok: true, professorId: "u1", name: "테스트 교수" });
    expect(seen).toEqual(["u1"]);
  });
});

describe("parseLoginForm", () => {
  const form = (entries: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(entries)) f.set(k, v);
    return f;
  };

  it("이메일 앞뒤 공백을 지우고 소문자로", () => {
    expect(parseLoginForm(form({ email: "  Gachon@AXAM.local ", password: "secret1" }))).toEqual({
      email: "gachon@axam.local",
      password: "secret1",
    });
  });

  it("비밀번호는 그대로 (공백도 비밀번호의 일부)", () => {
    expect(parseLoginForm(form({ email: "a@b.c", password: " pass word " }))?.password).toBe(" pass word ");
  });

  it("빈 칸이나 빠진 칸이면 null", () => {
    expect(parseLoginForm(form({ email: "", password: "secret1" }))).toBeNull();
    expect(parseLoginForm(form({ email: "a@b.c", password: "" }))).toBeNull();
    expect(parseLoginForm(form({ email: "a@b.c" }))).toBeNull();
  });

  it("@가 없는 이메일이나 터무니없이 긴 값은 null", () => {
    expect(parseLoginForm(form({ email: "gachon", password: "secret1" }))).toBeNull();
    expect(parseLoginForm(form({ email: `${"a".repeat(300)}@b.c`, password: "secret1" }))).toBeNull();
    expect(parseLoginForm(form({ email: "a@b.c", password: "p".repeat(1000) }))).toBeNull();
  });
});
