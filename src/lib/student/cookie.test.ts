// B-1 학생 쿠키 서명 (서버 규칙 1: 어느 응시인지는 서명된 쿠키에서만 꺼낸다)
import { describe, expect, it } from "vitest";

import { signStudentCookie, verifyStudentCookie } from "./cookie";

const SECRET = "s".repeat(32);
const OTHER_SECRET = "t".repeat(32);

describe("학생 쿠키 서명", () => {
  it("서명한 값을 그대로 되읽는다", () => {
    const value = signStudentCookie({ attemptId: 7, sessionNo: 3 }, SECRET);
    expect(verifyStudentCookie(value, SECRET)).toEqual({ attemptId: 7, sessionNo: 3 });
  });

  it("쿠키에는 응시 번호와 입장 번호 말고는 아무것도 없다 (응시 코드·가명이 들어가지 않는다)", () => {
    const value = signStudentCookie({ attemptId: 7, sessionNo: 3 }, SECRET);
    const [attempt, session, signature, ...rest] = value.split(".");
    expect([attempt, session]).toEqual(["7", "3"]);
    expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/); // HMAC-SHA256, base64url
    expect(rest).toEqual([]);
  });

  it("응시 번호를 바꾸면 받지 않는다 (남의 응시로 들어가기)", () => {
    const value = signStudentCookie({ attemptId: 7, sessionNo: 3 }, SECRET);
    expect(verifyStudentCookie(value.replace(/^7\./, "8."), SECRET)).toBeNull();
  });

  it("입장 번호를 바꾸면 받지 않는다 (끊긴 브라우저 되살리기)", () => {
    const value = signStudentCookie({ attemptId: 7, sessionNo: 3 }, SECRET);
    expect(verifyStudentCookie(value.replace(/^7\.3\./, "7.4."), SECRET)).toBeNull();
  });

  it("서명을 한 글자만 바꿔도 받지 않는다", () => {
    const value = signStudentCookie({ attemptId: 7, sessionNo: 3 }, SECRET);
    const last = value.at(-1) === "A" ? "B" : "A";
    expect(verifyStudentCookie(value.slice(0, -1) + last, SECRET)).toBeNull();
  });

  it("다른 비밀값으로 서명한 것은 받지 않는다", () => {
    const value = signStudentCookie({ attemptId: 7, sessionNo: 3 }, OTHER_SECRET);
    expect(verifyStudentCookie(value, SECRET)).toBeNull();
  });

  it.each([
    [undefined],
    [""],
    ["abc"],
    ["7.3"],
    ["7.3."],
    ["x.3.sig"],
    ["7.x.sig"],
    ["0.3.sig"],
    ["-7.3.sig"],
    ["7.0.sig"],
    ["07.3.sig"],
    ["7.3.sig.extra"],
  ])("모양이 틀린 값 %j는 오류 없이 받지 않는다", (value) => {
    expect(verifyStudentCookie(value, SECRET)).toBeNull();
  });

  it("응시 번호·입장 번호가 1 이상의 정수가 아니면 서명하지 않는다", () => {
    expect(() => signStudentCookie({ attemptId: 0, sessionNo: 1 }, SECRET)).toThrow();
    expect(() => signStudentCookie({ attemptId: 1, sessionNo: 0 }, SECRET)).toThrow();
    expect(() => signStudentCookie({ attemptId: 1.5, sessionNo: 1 }, SECRET)).toThrow();
  });

  it("비밀값이 32자보다 짧으면 서명도 확인도 하지 않는다 (설정 오류는 바로 드러나야 한다)", () => {
    const value = signStudentCookie({ attemptId: 7, sessionNo: 3 }, SECRET);
    expect(() => signStudentCookie({ attemptId: 7, sessionNo: 3 }, "short")).toThrow();
    expect(() => verifyStudentCookie(value, "short")).toThrow();
    expect(() => verifyStudentCookie(value, "")).toThrow();
  });
});
