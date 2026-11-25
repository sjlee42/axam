// 배포본 10명 동시 응시 (2번 지시서 4절): 학생 N명이 같은 순간에 들어와 쓰고, AI에 묻고, 내고, 확인 질문 3회를 끝낸다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/load_students.ts --exam <번호> [--students 10] [--timeup 2] [--out <폴더>]
//
// 학생 쪽 요청은 실제 화면과 같은 길로 보낸다: 서버 액션은 Next-Action 머리글 + React encodeReply 본문, AI는 route.
// 서버 액션 번호는 배포본의 화면 JS에서 액션 이름으로 찾는다 (빌드마다 바뀌므로 박아 두지 않는다).
// 계정은 LMS 학생 econstudent1..N (비밀번호 = 아이디, 05_운영/테스트계정.md). 응시 코드로 들어간다.
//
// 흐름 (단계마다 N명이 함께 넘어간다)
//   1. LMS 로그인 → 응시 코드 입장 → 한국어 → 시작
//   2. 소문항 1~4 차례로: 자동 저장 3번(2초 간격) → (묶음 B면) N명이 같은 순간에 시험 AI에 묻기 → [이 소문항 내기]
//      마지막 소문항은 같은 순간에 [이 소문항 내기]로 낸다. --last timeup이면 시간 끝 제출(submitAction "timeup")로 낸다
//      (시작 시각은 DB가 바꾸지 못하게 막으므로, 시간 끝은 실제 마감 + 15초가 지난 뒤에 --resume으로 돌린다).
//   --resume: --cookies 파일의 세션으로 이어 한다 (로그인·입장 건너뜀). --from-sub k부터, --only 1,2로 학생을 고른다.
//             --submit-only면 첫 소문항의 저장·AI 질문 없이 바로 낸다.
//   3. 확인 질문 3회: 준비(/exam/followup)를 화면처럼 2초마다 부른다 → 답 저장 → [이 답 내기]
//   4. DB에서 잰다: 마지막 저장 글 = DB, 시험 AI 지연(ai_calls), 공통 질문으로 대체된 회차 수
// --cookies 파일에 학생 쿠키를 남긴다 (ego 바둑판에 같은 세션을 띄우는 데 쓴다. 개발용 테스트 계정뿐이다). 값은 화면에 찍지 않는다.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { connect } from "./lib/common";

const require = createRequire(import.meta.url);
// 브라우저의 서버 액션 호출과 같은 본문을 만든다 (next가 들고 있는 React 클라이언트).
const { encodeReply } = require("next/dist/compiled/react-server-dom-webpack/client.node.js") as {
  encodeReply: (args: unknown[]) => Promise<string | FormData>;
};

type Sample = { what: string; student: number; ms: number; status: number; result: string; at: number };

const { values } = parseArgs({
  options: {
    exam: { type: "string" },
    students: { type: "string", default: "10" },
    last: { type: "string", default: "button" },
    resume: { type: "boolean", default: false },
    "from-sub": { type: "string", default: "1" },
    only: { type: "string" },
    "submit-only": { type: "boolean", default: false },
    base: { type: "string", default: "https://gachon-axam.vercel.app" },
    out: { type: "string", default: "." },
    cookies: { type: "string" },
    "pause-after-enter": { type: "string", default: "0" },
  },
});
const BASE = values.base!;
const N = Number(values.students);
const LAST = values.last === "timeup" ? "timeup" : "button";
const T0 = Date.now();
const STUDENT_COOKIE = "axam_student";

class Student {
  cookies = new Map<string, string>();
  constructor(readonly index: number) {}
  get account() {
    return `econstudent${this.index}`;
  }
  get cookie() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const at = pair.indexOf("=");
      const value = pair.slice(at + 1);
      if (value === "" || /max-age=0/i.test(c)) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), value);
    }
  }
}

const samples: Sample[] = [];
async function timed<T>(what: string, s: Student, run: () => Promise<{ status: number; result: string; value?: T }>): Promise<{ result: string; value?: T }> {
  const t0 = performance.now();
  try {
    const r = await run();
    samples.push({ what, student: s.index, ms: Math.round(performance.now() - t0), status: r.status, result: r.result, at: Date.now() - T0 });
    return r;
  } catch (e) {
    const result = `error: ${(e as Error).message}`;
    samples.push({ what, student: s.index, ms: Math.round(performance.now() - t0), status: 0, result, at: Date.now() - T0 });
    return { result };
  }
}

/** 서버 액션 응답(RSC)에서 액션의 돌려준 값 줄("1:…")을 꺼낸다. */
function actionValue(text: string): unknown {
  const line = text.split("\n").find((l) => l.startsWith("1:"));
  if (!line) return null;
  try {
    return JSON.parse(line.slice(2));
  } catch {
    return null;
  }
}

function resultOf(v: unknown): string {
  if (v && typeof v === "object" && "ok" in v) {
    const o = v as { ok: boolean; reason?: string; ready?: boolean; turn?: { outcome?: string } };
    if (!o.ok) return o.reason ?? "not ok";
    if (o.turn?.outcome) return o.turn.outcome;
    if (o.ready === false) return "not_ready";
    return "ok";
  }
  if (v && typeof v === "object" && "error" in v) return (v as { error: string | null }).error ?? "ok";
  return v === null ? "null" : "value";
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
  const redirected = res.headers.get("x-action-redirect");
  const value = res.status === 200 ? actionValue(text) : null;
  return { status: res.status, value, result: redirected ? `redirect ${redirected.split(";")[0]}` : res.status !== 200 ? `http ${res.status}` : resultOf(value) };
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

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

// 답안 글 (임의로 만든 글, 교수 자료 아님). 학생·저장마다 꼬리를 달리해 같은 글이 되지 않게 한다.
const ANSWERS = [
  "최저 시급은 법으로 정한, 고용주가 한 시간 일한 대가로 반드시 줘야 하는 가장 낮은 임금이다.",
  "노동 수요 곡선은 임금이 오를수록 고용주가 쓰려는 노동량이 줄어드는 우하향 곡선이다. 사장의 결정은 곡선이 움직인 것이 아니라 같은 곡선 위에서 더 높은 임금, 더 적은 노동량 쪽으로 옮겨 간 것이다.",
  "시급이 오르면 한 시간을 쉴 때 포기하는 돈이 커지므로 전에는 일하지 않던 사람도 일자리를 찾는다. 노동 공급 곡선이 우상향인 까닭이다.",
  "시급이 10% 오를 때 빵집은 고용이 그대로라 탄력성이 0이고, 오솔길은 25% 줄어 약 2.5, 분식집은 약 33% 줄어 약 3.3으로 가장 탄력적이다.",
];
const QUESTIONS = ["노동 수요 곡선 위의 이동과 곡선 자체의 이동은 어떻게 달라?", "노동 수요의 임금 탄력성은 어떻게 계산해?", "우하향 곡선이 무슨 뜻이야?", "탄력적이라는 말의 뜻을 알려 줘."];
const REPLIES = [
  "판단은 그대로입니다. 임금이 바뀌어 노동량이 바뀐 것이라 같은 곡선 위의 이동이기 때문입니다.",
  "달라집니다. 손님이 줄어 매출이 떨어진 것이면 임금이 아닌 다른 조건이 바뀐 것이라 곡선 자체가 왼쪽으로 옮겨 갑니다.",
  "잘 모르겠습니다.",
  "비용 때문입니다.",
];

async function main() {
  if (!values.exam) throw new Error("usage: load_students.ts --exam <번호>");
  const examId = Number(values.exam);
  const db = connect();
  const exam = await db.from("exams").select("exam_code").eq("id", examId).single();
  if (exam.error) throw exam.error;
  const subs = await db.from("subquestions").select("id, position, bundle, questions!inner (exam_id, position)").eq("questions.exam_id", examId);
  if (subs.error) throw subs.error;
  const ordered = subs.data.sort((a, b) => a.questions.position - b.questions.position || a.position - b.position);
  const all = Array.from({ length: N }, (_, i) => new Student(i + 1));
  const picked = values.only ? new Set(values.only.split(",").map(Number)) : null;
  const students = picked ? all.filter((s) => picked.has(s.index)) : all;
  let ok: Student[];
  let attemptOf: Map<number, number | undefined>;

  if (values.resume) {
    if (!values.cookies) throw new Error("--resume needs --cookies");
    const saved = JSON.parse(readFileSync(values.cookies, "utf8")) as { account: string; attemptId: number; cookies: Record<string, string> }[];
    for (const s of students) {
      const row = saved.find((r) => r.account === s.account);
      if (row) for (const [k, v] of Object.entries(row.cookies)) s.cookies.set(k, v);
    }
    ok = students.filter((s) => s.cookies.has(STUDENT_COOKIE));
    attemptOf = new Map(ok.map((s) => [s.index, saved.find((r) => r.account === s.account)?.attemptId]));
  } else {
    // 1. 로그인 → 입장 → 한국어 → 시작
    const loginIds = await actionIds("/lms/login");
    await Promise.all(
      students.map((s) => {
        const form = new FormData();
        form.set("email", `${s.account}@axam.local`);
        form.set("password", s.account);
        return timed("lms_login", s, () => callAction(s, loginIds, "lmsLoginAction", "/lms/login", [{ error: null, email: "" }, form]));
      }),
    );
    const enterIds = await actionIds("/lms/courses/econometrics/exam", students[0]);
    await Promise.all(
      students.map((s) => {
        const form = new FormData();
        form.set("examCode", exam.data.exam_code);
        return timed("enter", s, () => callAction(s, enterIds, "enterByCodeAction", "/lms/courses/econometrics/exam", [{ error: null, examCode: "" }, form]));
      }),
    );
    ok = students.filter((s) => s.cookies.has(STUDENT_COOKIE));
    console.log(`entered ${ok.length}/${students.length}`);
    if (ok.length === 0) throw new Error("no student could enter");
    const startIds = await actionIds("/exam", ok[0]);
    await Promise.all(ok.map((s) => timed("language", s, () => callAction(s, startIds, "chooseLanguageAction", "/exam", ["ko"]))));
    await Promise.all(ok.map((s) => timed("start", s, () => callAction(s, startIds, "startExamAction", "/exam", []))));
    // 화면 이름 "경제학생테스트k" → 응시 번호 (실명 대응표. 서버 열쇠로 읽는 개발용 스크립트다)
    const identities = await db.from("attempt_identities").select("attempt_id, name").eq("exam_id", examId);
    if (identities.error) throw identities.error;
    attemptOf = new Map(ok.map((s) => [s.index, identities.data.find((r) => r.name === `경제학생테스트${s.index}`)?.attempt_id]));
    if (values.cookies) writeFileSync(values.cookies, JSON.stringify(ok.map((s) => ({ account: s.account, attemptId: attemptOf.get(s.index), cookies: Object.fromEntries(s.cookies) }))));
  }
  if (ok.length === 0) throw new Error("no student session");
  const ids = await actionIds("/exam", ok[0]);
  console.log("attempts", JSON.stringify(Object.fromEntries(attemptOf)));
  const pauseMs = Number(values["pause-after-enter"]) * 1000;
  if (pauseMs > 0) {
    console.log(`pausing ${pauseMs / 1000}s (grid)`);
    await pause(pauseMs);
  }

  // 2. 소문항 차례로
  const lastOk = new Map<string, string>();
  const fromSub = Number(values["from-sub"]) - 1;
  for (const [k, sub] of ordered.entries()) {
    if (k < fromSub) continue;
    const last = k === ordered.length - 1;
    const writes = !(values["submit-only"] && k === fromSub);
    if (writes) await Promise.all(
      ok.map(async (s) => {
        await pause(Math.random() * 1500);
        for (let n = 1; n <= 3; n++) {
          const body = `${ANSWERS[k]} (학생 ${s.index}, 저장 ${n})` + " 이렇게 판단했다.".repeat(n);
          const r = await timed("save", s, () => callAction(s, ids, "saveAnswerAction", "/exam", [{ subquestionId: sub.id, body, pasted: false }]));
          if (r.result === "ok") lastOk.set(`${attemptOf.get(s.index)}:${sub.id}`, body);
          await pause(1500 + Math.random() * 1000);
        }
      }),
    );
    if (writes && sub.bundle === "B") {
      await Promise.all(ok.map((s, i) => timed("ask", s, () => callRoute(s, "/exam/ask", { subquestionId: sub.id, question: QUESTIONS[(i + k) % QUESTIONS.length] }))));
    }
    if (!last) {
      await Promise.all(ok.map((s) => timed("submit_sub", s, () => callAction(s, ids, "submitSubquestionAction", "/exam", [{ subquestionId: sub.id }]))));
      continue;
    }
    await Promise.all(
      ok.map((s) =>
        LAST === "timeup"
          ? timed("submit_timeup", s, () => callAction(s, ids, "submitAction", "/exam", ["timeup"]))
          : timed("submit_last_sub", s, () => callAction(s, ids, "submitSubquestionAction", "/exam", [{ subquestionId: sub.id }])),
      ),
    );
  }
  const submittedAt = Date.now();

  // 3. 확인 질문 3회 (1회차 준비 시간은 제출 시각부터, 2·3회차는 앞 회차를 낸 시각부터)
  await Promise.all(
    ok.map(async (s) => {
      for (let round = 1; round <= 3; round++) {
        const from = round === 1 ? submittedAt : Date.now();
        let ready = false;
        for (let tries = 0; tries < 60 && !ready; tries++) {
          const r = await timed(`followup_prepare_r${round}`, s, () => callRoute(s, "/exam/followup"));
          ready = r.result === "ok";
          if (!ready) await pause(2000);
        }
        samples.push({ what: `followup_ready_r${round}`, student: s.index, ms: Date.now() - from, status: ready ? 200 : 0, result: ready ? "ok" : "never", at: Date.now() - T0 });
        if (!ready) return;
        await pause(3000 + Math.random() * 4000); // 읽고 쓰는 시간
        const body = REPLIES[(s.index + round) % REPLIES.length];
        await timed("followup_save", s, () => callAction(s, ids, "saveFollowupAnswerAction", "/exam", [{ round, body, pasted: false }]));
        await timed("followup_submit", s, () => callAction(s, ids, "submitFollowupRoundAction", "/exam", [{ round, mode: "button" }]));
      }
    }),
  );

  // 4. DB로 확인
  let same = 0;
  const diff: string[] = [];
  for (const [key, body] of lastOk) {
    const [attemptId, subId] = key.split(":").map(Number);
    const w = await db.from("answers").select("id").eq("attempt_id", attemptId).eq("subquestion_id", subId).single();
    if (w.error) throw w.error;
    const lastRev = await db.from("answer_revisions").select("body").eq("answer_id", w.data.id).is("followup_round_id", null).order("id", { ascending: false }).limit(1).single();
    if (lastRev.error) throw lastRev.error;
    if (lastRev.data.body === body) same++;
    else diff.push(key);
  }
  console.log(`last saved body matches DB: ${same} / ${lastOk.size}${diff.length ? ` (different: ${diff.join(", ")})` : ""}`);
  const attemptIds = [...attemptOf.values()].filter((x): x is number => typeof x === "number");
  const rounds = await db.from("followup_rounds").select("attempt_id, round, sample_id").in("attempt_id", attemptIds);
  const status = await db.from("attempts").select("id, status").in("id", attemptIds);
  const calls = await db.from("ai_calls").select("purpose, latency_ms, ok").in("attempt_id", attemptIds);
  const byPurpose = new Map<string, { n: number; failed: number; ms: number[] }>();
  for (const c of calls.data ?? []) {
    const g = byPurpose.get(c.purpose) ?? { n: 0, failed: 0, ms: [] };
    g.n++;
    if (!c.ok) g.failed++;
    if (c.latency_ms !== null) g.ms.push(c.latency_ms);
    byPurpose.set(c.purpose, g);
  }
  const ai = [...byPurpose].map(([purpose, g]) => ({ purpose, n: g.n, failed: g.failed, median: percentile(g.ms, 50), p95: percentile(g.ms, 95), max: Math.max(...g.ms) }));
  console.table(ai);
  const commons = (rounds.data ?? []).filter((r) => r.sample_id !== null).length;
  console.log(`followup rounds: ${rounds.data?.length} rows, common fallback ${commons}`);
  console.log(`attempt status: ${JSON.stringify((status.data ?? []).map((r) => r.status))}`);

  const rows = summarize();
  const failed = samples.filter((x) => x.result !== "ok" && x.result !== "not_ready" && x.result !== "answered" && !x.result.startsWith("redirect"));
  console.log(`not-ok requests: ${failed.length}`, JSON.stringify(failed.slice(0, 20)));
  mkdirSync(values.out!, { recursive: true });
  const file = join(values.out!, `시험${examId}_${ok.length}명_${LAST}_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ exam: examId, students: ok.map((s) => s.index), last: LAST, base: BASE, wallMs: Date.now() - T0, summary: rows, ai, commons, verify: { same, total: lastOk.size, diff }, samples }, null, 2));
  console.log(`saved ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
