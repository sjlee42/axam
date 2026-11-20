// 배포본 몰림 확인 (구현순서 '합류 지점' 2번): 여러 학생이 같은 순간에 쓰는 경우를 HTTP로 흉내 낸다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/load_students.ts --exam <번호> --step <단계> [옵션]
//
// 단계 (한 번 실행에 하나, 학생 상태는 DB가 들고 있으므로 단계마다 같은 학번·이름으로 다시 들어온다)
//   enter     학생 N명이 동시에 학번·이름·시험ID로 들어와(처음이면 응시가 생긴다) 한국어를 고르고 [시작]한다.
//   save      N명이 --seconds 동안 자동 저장을 보낸다 (화면처럼 학생마다 한 번에 하나, 간격 --interval ms ± 흔들림).
//             끝나면 DB의 마지막 답안 줄이 학생이 마지막으로 성공한 글과 같은지 본다 (저장 누락·순서 꼬임).
//   ask       N명이 같은 순간에 시험 AI에 묻는다 (/exam/ask). Claude 호출 N번.
//   submit    N명이 같은 순간에 제출하고, 바로 확인 질문 준비(/exam/followup)를 부른다. Claude 호출 N × 소문항 수.
//   finish    N명이 확인 답을 저장하고 같은 순간에 끝낸다 (AI 없음).
//   --from k  학번 LOAD-k부터 N명 (이름은 "몰림 k"). 단계마다 같은 학생을 고르려면 같은 --from·--students를 준다.
//
// 학생 쪽 요청은 실제 화면과 같은 길로 보낸다: 서버 액션은 Next-Action 머리글 + React encodeReply 본문, AI는 route.
// 서버 액션 번호는 배포본의 화면 JS에서 액션 이름으로 찾는다 (빌드마다 바뀌므로 박아 두지 않는다).
// 결과는 --out 폴더에 단계마다 json으로 남긴다 (요청별 지연·결과). 쿠키 값은 찍지 않는다.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { connect, stampOf } from "./lib/common";

const require = createRequire(import.meta.url);
// 브라우저의 서버 액션 호출과 같은 본문을 만든다 (next가 들고 있는 React 클라이언트).
const { encodeReply } = require("next/dist/compiled/react-server-dom-webpack/client.node.js") as {
  encodeReply: (args: unknown[]) => Promise<string | FormData>;
};

type Sample = { step: string; what: string; student: number; ms: number; status: number; result: string };

const { values } = parseArgs({
  options: {
    exam: { type: "string" },
    step: { type: "string" },
    students: { type: "string", default: "10" },
    from: { type: "string", default: "0" },
    seconds: { type: "string", default: "60" },
    interval: { type: "string", default: "2000" },
    base: { type: "string", default: "https://axam-dusky.vercel.app" },
    out: { type: "string", default: "../../03_검증/몰림확인" },
  },
});
const BASE = values.base!;
const STEP = values.step!;
const N = Number(values.students);
const FROM = Number(values.from);

class Student {
  cookies = new Map<string, string>();
  constructor(
    readonly index: number,
    readonly examCode: string,
  ) {}
  get studentNo() {
    return `LOAD-${String(this.index).padStart(4, "0")}`;
  }
  get name() {
    return `몰림 ${this.index}`;
  }
  get cookie() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const at = pair.indexOf("=");
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }
}

const samples: Sample[] = [];
async function timed<T>(what: string, s: Student, run: () => Promise<{ status: number; result: string; value?: T }>): Promise<T | undefined> {
  const t0 = performance.now();
  try {
    const r = await run();
    samples.push({ step: STEP, what, student: s.index, ms: Math.round(performance.now() - t0), status: r.status, result: r.result });
    return r.value;
  } catch (e) {
    samples.push({ step: STEP, what, student: s.index, ms: Math.round(performance.now() - t0), status: 0, result: `error: ${(e as Error).message}` });
    return undefined;
  }
}

/** 서버 액션 응답(RSC)에서 액션의 돌려준 값 줄("1:…")을 꺼낸다. */
function actionValue(text: string): unknown {
  const line = text.split("\n").find((l) => l.startsWith("1:"));
  if (!line) return null;
  try {
    return JSON.parse(line.slice(2));
  } catch {
    return null; // redirect 등 값이 아닌 줄
  }
}

async function callAction(s: Student, ids: Map<string, string>, name: string, path: string, args: unknown[]) {
  const id = ids.get(name);
  if (!id) throw new Error(`action ${name} not found in the deployed bundle`);
  const res = await fetch(BASE + path, {
    method: "POST",
    redirect: "manual",
    headers: { "Next-Action": id, Accept: "text/x-component", Origin: BASE, cookie: s.cookie },
    body: await encodeReply(args),
  });
  s.take(res);
  const text = await res.text();
  const value = res.status === 200 ? actionValue(text) : null;
  return { status: res.status, value, result: res.status !== 200 ? `http ${res.status}` : resultOf(value) };
}

async function callRoute(s: Student, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { Origin: BASE, cookie: s.cookie, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  s.take(res);
  const text = await res.text();
  let value: unknown = null;
  try {
    value = JSON.parse(text);
  } catch {
    /* 5xx 화면 등 */
  }
  return { status: res.status, value, result: res.status !== 200 ? `http ${res.status}` : resultOf(value) };
}

function resultOf(v: unknown): string {
  if (v && typeof v === "object" && "ok" in v) {
    const o = v as { ok: boolean; reason?: string; ready?: boolean; turn?: { outcome?: string } };
    if (!o.ok) return o.reason ?? "not ok";
    if (o.turn?.outcome) return o.turn.outcome;
    if (o.ready === false) return "not_ready";
    return "ok";
  }
  return v === null ? "null" : "value";
}

/** 화면 JS에서 서버 액션 이름 → 번호. */
async function actionIds(page: string, s?: Student): Promise<Map<string, string>> {
  const html = await (await fetch(BASE + page, { headers: s ? { cookie: s.cookie } : {} })).text();
  const out = new Map<string, string>();
  for (const chunk of new Set(html.match(/\/_next\/static\/[^"]+?\.js/g) ?? [])) {
    const js = await (await fetch(BASE + chunk)).text();
    for (const m of js.matchAll(/createServerReference\)\("([0-9a-f]+)"[^"]*"(\w+)"/g)) out.set(m[2], m[1]);
  }
  return out;
}

async function enter(s: Student, entryIds: Map<string, string>) {
  const form = new FormData();
  form.set("studentNo", s.studentNo);
  form.set("name", s.name);
  form.set("examCode", s.examCode);
  return timed("enter", s, async () => {
    const r = await callAction(s, entryIds, "enterAction", "/", [{ error: null, studentNo: "", name: "", examCode: "" }, form]);
    // 성공하면 값 대신 /exam으로 보내는 redirect가 오고 쿠키가 붙는다
    return { status: r.status, result: s.cookies.size > 0 ? "ok" : r.result };
  });
}

function percentile(xs: number[], p: number) {
  const a = [...xs].sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)] : 0;
}

function summarize() {
  const groups = new Map<string, Sample[]>();
  for (const x of samples) groups.set(x.what, [...(groups.get(x.what) ?? []), x]);
  const rows = [...groups].map(([what, xs]) => {
    const ms = xs.map((x) => x.ms);
    const results: Record<string, number> = {};
    for (const x of xs) results[x.result] = (results[x.result] ?? 0) + 1;
    return { what, n: xs.length, median: percentile(ms, 50), p95: percentile(ms, 95), max: Math.max(...ms), results };
  });
  console.table(rows.map((r) => ({ ...r, results: JSON.stringify(r.results) })));
  return rows;
}

async function main() {
  if (!values.exam || !STEP) throw new Error("usage: load_students.ts --exam <번호> --step enter|save|ask|submit|finish");
  const examId = Number(values.exam);
  const db = connect();
  const exam = await db.from("exams").select("exam_code").eq("id", examId).single();
  if (exam.error) throw exam.error;
  const subs = await db.from("subquestions").select("id, position, questions!inner (exam_id, position)").eq("questions.exam_id", examId);
  if (subs.error) throw subs.error;
  const subIds = subs.data.sort((a, b) => a.questions.position - b.questions.position || a.position - b.position).map((s) => s.id);
  const students = Array.from({ length: N }, (_, i) => new Student(FROM + i, exam.data.exam_code));

  const entryIds = await actionIds("/");
  // 단계마다 다시 들어온다 (입장하면 쿠키가 새로 나온다. 이어 하기와 같은 길)
  await Promise.all(students.map((s) => enter(s, entryIds)));
  // 학번 → 응시 번호 (실명 대응표. 서버 열쇠로 읽는 개발용 스크립트다)
  const identities = await db.from("attempt_identities").select("attempt_id, student_no").eq("exam_id", examId).in("student_no", students.map((s) => s.studentNo));
  if (identities.error) throw identities.error;
  const attemptOfNo = new Map(identities.data.map((r) => [r.student_no, r.attempt_id]));
  const attemptOf = new Map(students.map((s) => [s, attemptOfNo.get(s.studentNo)]));
  const ok = students.filter((s) => s.cookies.size > 0);
  if (ok.length === 0) throw new Error("no student could enter");
  const ids = await actionIds("/exam", ok[0]);

  const startedAt = Date.now();
  if (STEP === "enter") {
    await Promise.all(ok.map((s) => timed("language", s, () => callAction(s, ids, "chooseLanguageAction", "/exam", ["ko"]))));
    await Promise.all(ok.map((s) => timed("start", s, () => callAction(s, ids, "startExamAction", "/exam", []))));
  }

  if (STEP === "save") {
    const until = Date.now() + Number(values.seconds) * 1000;
    const interval = Number(values.interval);
    const lastOk = new Map<string, string>(); // `${attempt}:${sub}` → 마지막으로 성공한 글
    await Promise.all(
      ok.map(async (s) => {
        let n = 0;
        await new Promise((r) => setTimeout(r, Math.random() * interval)); // 학생마다 시작을 흩뜨린다
        while (Date.now() < until) {
          n++;
          const sub = subIds[n % subIds.length];
          const body = `몰림 확인 학생 ${s.index} 저장 ${n}. ` + "공정성 이론으로 보면 이 팀은 불공정을 느꼈다. ".repeat(1 + (n % 6));
          const r = await timed("save", s, async () => {
            const x = await callAction(s, ids, "saveAnswerAction", "/exam", [{ subquestionId: sub, body, pasted: false }]);
            return { ...x, value: x.result };
          });
          if (r === "ok") lastOk.set(`${attemptOf.get(s)}:${sub}`, body);
          await new Promise((r2) => setTimeout(r2, interval * (0.5 + Math.random())));
        }
      }),
    );
    // DB의 마지막 답안 줄과 견준다
    let same = 0;
    const diff: string[] = [];
    for (const [key, body] of lastOk) {
      const [attemptId, subId] = key.split(":").map(Number);
      const w = await db.from("answers").select("id").eq("attempt_id", attemptId).eq("subquestion_id", subId).single();
      if (w.error) throw w.error;
      const last = await db.from("answer_revisions").select("body").eq("answer_id", w.data.id).eq("is_followup", false).order("id", { ascending: false }).limit(1).single();
      if (last.error) throw last.error;
      if (last.data.body === body) same++;
      else diff.push(key);
    }
    console.log(`last saved body matches DB: ${same} / ${lastOk.size}${diff.length ? ` (different: ${diff.join(", ")})` : ""}`);
    samples.push({ step: STEP, what: "verify_last_body", student: -1, ms: 0, status: 200, result: `${same}/${lastOk.size}` });
  }

  if (STEP === "ask") {
    const questions = ["공정성 이론이 무엇인지 설명해 줘.", "자기결정성 이론의 정의가 뭐야?", "기대이론에서 수단성은 무슨 뜻이야?", "내재적 동기와 외재적 동기의 차이를 알려 줘."];
    await Promise.all(
      ok.map((s, i) =>
        timed("ask", s, async () => {
          const r = await callRoute(s, "/exam/ask", { subquestionId: subIds[0], question: questions[i % questions.length] });
          return r;
        }),
      ),
    );
  }

  if (STEP === "submit") {
    await Promise.all(ok.map((s) => timed("submit", s, () => callAction(s, ids, "submitAction", "/exam", ["button"]))));
    // 화면처럼: 준비가 안 끝났으면(ready false) 다시 부른다
    await Promise.all(
      ok.map(async (s) => {
        for (let tries = 0; tries < 4; tries++) {
          const v = await timed("followup_prepare", s, async () => {
            const r = await callRoute(s, "/exam/followup");
            return { ...r, value: r.result };
          });
          if (v !== "not_ready") break;
        }
      }),
    );
  }

  if (STEP === "finish") {
    await Promise.all(
      ok.map((s) =>
        timed("followup_save", s, () => callAction(s, ids, "saveFollowupAnswerAction", "/exam", [{ subquestionId: subIds[0], body: "제 판단은 그대로입니다. 평가 기준이 여전히 불분명하기 때문입니다.", pasted: false }])),
      ),
    );
    await Promise.all(ok.map((s) => timed("followup_submit", s, () => callAction(s, ids, "submitFollowupAction", "/exam", ["button"]))));
  }

  const wall = Date.now() - startedAt;
  console.log(`step ${STEP}: ${ok.length}/${students.length} students entered, ${samples.length} requests, ${(wall / 1000).toFixed(1)}s`);
  const rows = summarize();
  mkdirSync(values.out!, { recursive: true });
  const file = join(values.out!, `시험${examId}_${STEP}_${N}명_${stampOf(new Date())}.json`);
  writeFileSync(file, JSON.stringify({ exam: examId, step: STEP, students: N, from: FROM, base: BASE, wallMs: wall, summary: rows, samples }, null, 2));
  console.log(`saved ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
