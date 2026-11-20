// 학생 쿠키 서명 (서버 규칙 1). 값은 "<응시 번호>.<입장 번호>.<HMAC-SHA256 base64url>".
// 학번·이름·가명은 담지 않는다. 쿠키를 훔쳐봐도 누구인지 알 수 없고, 고치면 서명이 맞지 않는다.
// 순수 함수라 server-only를 붙이지 않는다 (테스트가 직접 부른다). 비밀값은 부르는 쪽이 넘긴다.
import { createHmac, timingSafeEqual } from "node:crypto";

export type StudentCookiePayload = { attemptId: number; sessionNo: number };

const MIN_SECRET_LENGTH = 32;
const VERSION = "v1"; // 서명 대상에만 들어간다. 모양을 바꾸면 올려서 예전 쿠키를 모두 무효로 만든다.
const POSITIVE_INT = /^[1-9][0-9]{0,15}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/;

function checkSecret(secret: string) {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`student cookie secret must be at least ${MIN_SECRET_LENGTH} characters`);
  }
}

function mac(attemptId: string, sessionNo: string, secret: string): string {
  return createHmac("sha256", secret).update(`${VERSION}.${attemptId}.${sessionNo}`).digest("base64url");
}

export function signStudentCookie(payload: StudentCookiePayload, secret: string): string {
  checkSecret(secret);
  const { attemptId, sessionNo } = payload;
  if (!Number.isSafeInteger(attemptId) || attemptId < 1 || !Number.isSafeInteger(sessionNo) || sessionNo < 1) {
    throw new Error("student cookie: attemptId and sessionNo must be positive integers");
  }
  const a = String(attemptId);
  const s = String(sessionNo);
  return `${a}.${s}.${mac(a, s, secret)}`;
}

/** 서명이 맞으면 내용을, 아니면(모양이 틀린 것 포함) null. 비밀값 설정이 틀렸으면 예외. */
export function verifyStudentCookie(value: string | undefined, secret: string): StudentCookiePayload | null {
  checkSecret(secret);
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [a, s, sig] = parts;
  if (!POSITIVE_INT.test(a) || !POSITIVE_INT.test(s) || !SIGNATURE.test(sig)) return null;

  const expected = Buffer.from(mac(a, s, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  const attemptId = Number(a);
  const sessionNo = Number(s);
  if (!Number.isSafeInteger(attemptId) || !Number.isSafeInteger(sessionNo)) return null;
  return { attemptId, sessionNo };
}
