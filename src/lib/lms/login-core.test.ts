import { describe, expect, it } from "vitest";

import { parseLmsLogin, resolveLmsViewer } from "./login-core";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("parseLmsLogin", () => {
  it("uses the email as is (lowercased, trimmed) for professors and students alike", () => {
    expect(parseLmsLogin(form({ email: " Prof@Gachon.ac.kr ", password: "pw" }))).toEqual({ email: "prof@gachon.ac.kr", password: "pw" });
    expect(parseLmsLogin(form({ email: "student@axam.local", password: "pw" }))).toEqual({ email: "student@axam.local", password: "pw" });
  });

  it("rejects a student number instead of an email", () => {
    expect(parseLmsLogin(form({ email: "202600001", password: "pw" }))).toBeNull();
  });

  it("rejects empty fields and malformed emails", () => {
    expect(parseLmsLogin(form({ email: "", password: "pw" }))).toBeNull();
    expect(parseLmsLogin(form({ email: "a@b.kr", password: "" }))).toBeNull();
    expect(parseLmsLogin(form({ email: "a @b.kr", password: "pw" }))).toBeNull();
    expect(parseLmsLogin(form({ email: "a@", password: "pw" }))).toBeNull();
    expect(parseLmsLogin(new FormData())).toBeNull();
  });
});

describe("resolveLmsViewer", () => {
  it("prefers the professor row", () => {
    expect(resolveLmsViewer({ name: "시범 교수" }, { role: "student", student_no: "1", name: "x" })).toEqual({ role: "professor", name: "시범 교수" });
  });

  it("reads a student from app_metadata", () => {
    expect(resolveLmsViewer(null, { role: "student", student_no: "202600001", name: "시범 학생" })).toEqual({
      role: "student",
      name: "시범 학생",
      studentNo: "202600001",
    });
  });

  it("returns null for anyone else or incomplete student data", () => {
    expect(resolveLmsViewer(null, undefined)).toBeNull();
    expect(resolveLmsViewer(null, { role: "student", student_no: "202600001" })).toBeNull();
    expect(resolveLmsViewer(null, { role: "admin" })).toBeNull();
  });
});
