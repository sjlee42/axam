// 교수 계정 하나 만들기 (공개 가입은 꺼져 있어 서버 열쇠로 만든다). auth.users + public.professors 한 줄.
// 실행: pnpm exec tsx --env-file=.env.local scripts/create_professor.ts --email <이메일> --name <이름> [--password <비밀번호>]
//
//   * 비밀번호를 주지 않으면 20자 난수로 만들고 한 번만 찍는다. 다시 볼 수 없으니 바로 옮겨 적는다.
//   * 이메일 확인은 건너뛴다(email_confirm). 서버 열쇠 값은 찍지 않는다.
import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";

import { connect } from "./lib/common";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

function randomPassword(length = 20): string {
  return Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

async function main() {
  const { values } = parseArgs({ options: { email: { type: "string" }, name: { type: "string" }, password: { type: "string" } } });
  if (!values.email || !values.name) throw new Error("--email, --name are required");
  const password = values.password ?? randomPassword();
  if (password.length < 12) throw new Error("password must be at least 12 characters");

  const db = connect();
  const { data, error } = await db.auth.admin.createUser({ email: values.email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  const { error: pErr } = await db.from("professors").insert({ id: data.user.id, name: values.name });
  if (pErr) {
    await db.auth.admin.deleteUser(data.user.id);
    throw new Error(`professors insert failed (auth user removed): ${pErr.message}`);
  }
  console.log(`교수 계정을 만들었습니다: ${values.email} / ${values.name}`);
  if (!values.password) console.log(`비밀번호(한 번만 보입니다): ${password}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
