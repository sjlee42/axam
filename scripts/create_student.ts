// 시연용 LMS(/lms)의 학생 계정 하나 만들기. auth.users 한 줄만 만든다 (DB 표는 바꾸지 않는다).
// 실행: pnpm exec tsx --env-file=.env.local scripts/create_student.ts --email <이메일> --no <학번> --name <이름> [--password <비밀번호>]
//
//   * 로그인은 이메일 + 비밀번호다 (교수와 같다). 학번은 응시 기록에 쓰려고 app_metadata에만 넣는다.
//   * 학번·이름은 app_metadata에 넣는다. 서버 열쇠로만 바꿀 수 있는 칸이라 학생이 스스로 고칠 수 없다.
//   * 비밀번호를 주지 않으면 20자 난수로 만들고 한 번만 찍는다.
import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";

import { connect } from "./lib/common";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
const MIN_PASSWORD = 12;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function randomPassword(length = 20): string {
  return Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

async function main() {
  const { values } = parseArgs({
    options: { email: { type: "string" }, no: { type: "string" }, name: { type: "string" }, password: { type: "string" } },
  });
  if (!values.email || !values.no || !values.name) throw new Error("--email, --no, --name are required");
  const email = values.email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error("--email must be an email address");
  if (!/^[A-Za-z0-9-]{1,30}$/.test(values.no)) throw new Error("--no must be letters, digits or - (up to 30)");
  const password = values.password ?? randomPassword();
  if (password.length < MIN_PASSWORD) throw new Error(`password must be at least ${MIN_PASSWORD} characters`);

  const { error } = await connect().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: "student", student_no: values.no, name: values.name },
  });
  if (error) throw new Error(`createUser failed: ${error.message}`);
  console.log(`학생 계정을 만들었습니다: ${email} / ${values.no} ${values.name}`);
  if (!values.password) console.log(`비밀번호(한 번만 보입니다): ${password}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
