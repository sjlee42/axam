import "server-only";

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import fixtureJson from "./fixture.json";
import { blockedWrite, emptyRead, requestKey, requestKind, transformBody, type Fixture, type RecordedResponse } from "./fetch-core";

// Supabase 클라이언트에 끼우는 fetch. 재생(데모)과 녹화(로컬) 두 가지. 판단은 fetch-core.ts.

const fixture = fixtureJson as Fixture;

function toResponse(r: RecordedResponse): Response {
  return new Response(r.status === 204 || r.status === 304 ? null : r.body, { status: r.status, headers: r.headers });
}

async function describe(input: RequestInfo | URL, init?: RequestInit) {
  const req = new Request(input, init);
  const body = req.method === "GET" || req.method === "HEAD" ? null : await req.text();
  return {
    method: req.method,
    url: req.url,
    accept: req.headers.get("accept"),
    prefer: req.headers.get("prefer"),
    body: body || null,
    headers: req.headers,
  };
}

/** 데모: 녹화본에서 돌려준다. 없는 읽기는 빈 결과, 쓰기는 막는다. 밖으로 나가는 요청은 없다. */
export const replayFetch: typeof fetch = async (input, init) => {
  const d = await describe(input, init);
  if (requestKind(d.method, d.url) === "write") return toResponse(blockedWrite());
  const hit = fixture[requestKey(d)];
  if (!hit && process.env.NODE_ENV !== "production") console.warn("[demo] 녹화본에 없는 읽기:", requestKey(d));
  return toResponse(hit ?? emptyRead(d.accept));
};

const RECORDING_PATH = join(process.cwd(), ".demo", "recording.json");

function loadRecording(): Fixture {
  try {
    return JSON.parse(readFileSync(RECORDING_PATH, "utf8")) as Fixture;
  } catch {
    return {};
  }
}

/** 녹화: 읽기만 실제 DB로 보내고 (데모용으로 고친) 응답을 .demo/recording.json에 쌓는다. 쓰기는 보내지 않는다. */
export const recordingFetch: typeof fetch = async (input, init) => {
  const d = await describe(input, init);
  if (requestKind(d.method, d.url) === "write") {
    console.warn("[demo record] 쓰기를 막음:", d.method, new URL(d.url).pathname);
    return toResponse(blockedWrite());
  }
  const res = await fetch(d.url, { method: d.method, headers: d.headers, body: d.body ?? undefined });
  const raw = await res.text();
  const keep: Record<string, string> = {};
  for (const h of ["content-type", "content-range"]) {
    const v = res.headers.get(h);
    if (v) keep[h] = v;
  }
  const recorded: RecordedResponse = { status: res.status, headers: keep, body: transformBody(new URL(d.url).pathname, raw) };
  const all = loadRecording();
  all[requestKey(d)] = recorded;
  mkdirSync(dirname(RECORDING_PATH), { recursive: true });
  writeFileSync(RECORDING_PATH, JSON.stringify(all, null, 1));
  return toResponse(recorded);
};
