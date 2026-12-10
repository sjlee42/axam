// 데모 녹화·재생의 순수 판단 (DB·파일·next에 기대지 않는다). demo/fetch.ts가 쓴다.

import { DEMO_EXAM_ID, DEMO_EXAM_TITLE, DEMO_HIDDEN_ATTEMPT_IDS, DEMO_PROFESSOR_NAME } from "./config";

export type RecordedResponse = { status: number; headers: Record<string, string>; body: string };
export type Fixture = Record<string, RecordedResponse>;

/** 읽기만 하는 DB 함수 (POST지만 녹화·재생한다). 나머지 rpc는 상태를 바꾸므로 막는다. */
export const READ_ONLY_RPCS: ReadonlySet<string> = new Set(["current_subquestion"]);

/** 같은 읽기면 같은 열쇠: 방식 + 경로 + 정렬한 쿼리 + 결과 모양(accept·prefer) + 본문. 주소의 호스트는 뺀다. */
export function requestKey(input: { method: string; url: string; accept: string | null; prefer: string | null; body: string | null }): string {
  const u = new URL(input.url);
  const params = [...u.searchParams.entries()].sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = params.map(([k, v]) => `${k}=${v}`).join("&");
  return [input.method.toUpperCase(), `${u.pathname}?${query}`, input.accept ?? "", input.prefer ?? "", input.body ?? ""].join(" | ");
}

export type RequestKind = "read" | "write";

/** GET·HEAD와 읽기 전용 rpc는 읽기. 그 밖(쓰기·상태 함수·Storage 올리기·로그인)은 쓰기로 보고 막는다. */
export function requestKind(method: string, url: string): RequestKind {
  const m = method.toUpperCase();
  const path = new URL(url).pathname;
  if (path.startsWith("/auth/")) return "write";
  if (m === "GET" || m === "HEAD") return "read";
  const rpc = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(path);
  return m === "POST" && rpc && READ_ONLY_RPCS.has(rpc[1]) ? "read" : "write";
}

/** 녹화본에 없는 읽기의 대답: 한 줄을 바란 요청은 '없음'(PGRST116), 목록이면 빈 목록. */
export function emptyRead(accept: string | null): RecordedResponse {
  if (accept?.includes("vnd.pgrst.object")) {
    return {
      status: 406,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "PGRST116", details: "demo", hint: null, message: "JSON object requested, multiple (or no) rows returned" }),
    };
  }
  return { status: 200, headers: { "content-type": "application/json", "content-range": "*/0" }, body: "[]" };
}

/** 쓰기는 어디에도 보내지 않고 실패로 돌려준다. 화면은 저장 실패로 보여 준다. */
export function blockedWrite(): RecordedResponse {
  return {
    status: 403,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "DEMO", details: null, hint: null, message: "읽기 전용 데모라 저장하지 않습니다." }),
  };
}

type Row = Record<string, unknown>;

/**
 * 녹화하기 전에 응답을 데모용으로 고친다 (재생은 고친 것을 그대로 돌려준다).
 *   - 시험 줄(exams 표, 또는 다른 표에 exams로 엮여 온 줄): 데모 시험만 남기고(다른 시험은 공개하지 않는다)
 *     상태를 '채점'으로, 제목을 데모 제목으로.
 *   - 교수 줄(professors): 이름을 데모 교수로.
 *   - 응시 줄(attempts): 숨기기로 한 응시(DEMO_HIDDEN_ATTEMPT_IDS)를 뺀다.
 */
export function transformBody(path: string, body: string): string {
  const table = /^\/rest\/v1\/([a-z_]+)$/.exec(path)?.[1] ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  const fixExam = (row: Row): Row => {
    const out = { ...row };
    if ("status" in out) out.status = "grading";
    if ("title" in out) out.title = DEMO_EXAM_TITLE;
    return out;
  };
  const isDemoExam = (row: Row) => !("id" in row) || row.id === DEMO_EXAM_ID;
  const isShownAttempt = (row: Row) => !("id" in row) || !DEMO_HIDDEN_ATTEMPT_IDS.includes(row.id as number);
  const keep = (kind: string, row: Row) => (kind === "exams" ? isDemoExam(row) : kind === "attempts" ? isShownAttempt(row) : true);
  /** kind: 이 값이 어느 표의 줄인가 (exams·professors면 고친다). 엮여 온 표는 열쇠 이름이 표 이름이다. */
  const walk = (value: unknown, kind: string): unknown => {
    if (Array.isArray(value)) {
      const rows = value.filter((r) => !isRow(r) || keep(kind, r));
      return rows.map((r) => walk(r, kind));
    }
    if (!isRow(value)) return value;
    let row: Row = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    if (kind === "exams") row = fixExam(row);
    if (kind === "professors" && "name" in row) row = { ...row, name: DEMO_PROFESSOR_NAME };
    return row;
  };
  if (isRow(parsed) && !keep(table, parsed)) return "null";
  return JSON.stringify(walk(parsed, table));
}

function isRow(v: unknown): v is Row {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
