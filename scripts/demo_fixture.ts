// 데모 녹화본(.demo/recording.json)을 검사해 공개 데모용 src/lib/demo/fixture.json으로 옮긴다.
// 녹화: AXAM_DEMO_RECORD=1 pnpm dev 로 띄우고 교수·학생 역할로 데모 화면을 돈다 (src/lib/demo/config.ts).
// 실행: pnpm exec tsx scripts/demo_fixture.ts
//
// 공개 저장소에 들어가는 파일이므로 다음 중 하나라도 걸리면 쓰지 않는다:
//   데모 시험 말고 다른 시험 번호, 이메일 주소, 실명표(attempt_identities)·교수표(professors) 응답, 실패 응답.
import { readFileSync, writeFileSync } from "node:fs";

const DEMO_EXAM_ID = 34; // src/lib/demo/config.ts와 같은 값
const recording = JSON.parse(readFileSync(".demo/recording.json", "utf8")) as Record<string, { status: number; body: string }>;

const problems: string[] = [];
for (const [key, res] of Object.entries(recording)) {
  const path = key.split(" | ")[1] ?? "";
  if (/\/(attempt_identities|professors)\?/.test(path)) problems.push(`실명·교수 표: ${path}`);
  if (res.status >= 300) problems.push(`실패 응답 ${res.status}: ${path}`);
  for (const m of key.matchAll(/exam_id=eq\.(\d+)/g)) if (Number(m[1]) !== DEMO_EXAM_ID) problems.push(`다른 시험(주소): ${m[1]}`);
  for (const m of res.body.matchAll(/"exam_id":(\d+)/g)) if (Number(m[1]) !== DEMO_EXAM_ID) problems.push(`다른 시험(본문): ${m[1]}`);
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(res.body)) problems.push(`이메일 주소: ${path}`);
}
if (problems.length > 0) {
  console.error([...new Set(problems)].join("\n"));
  process.exit(1);
}
writeFileSync("src/lib/demo/fixture.json", JSON.stringify(recording));
console.log(`fixture.json: ${Object.keys(recording).length}개 응답`);
