import { describe, expect, it } from "vitest";

import { DEMO_EXAM_ID, DEMO_EXAM_TITLE, DEMO_HIDDEN_ATTEMPT_IDS, DEMO_PROFESSOR_NAME } from "./config";
import { blockedWrite, emptyRead, requestKey, requestKind, transformBody } from "./fetch-core";

const BASE = "https://x.supabase.co";

describe("requestKey", () => {
  it("호스트를 빼고 쿼리 순서를 맞춘다", () => {
    const a = requestKey({ method: "get", url: `${BASE}/rest/v1/exams?b=2&a=1`, accept: null, prefer: null, body: null });
    const b = requestKey({ method: "GET", url: "https://demo.invalid/rest/v1/exams?a=1&b=2", accept: null, prefer: null, body: null });
    expect(a).toBe(b);
  });

  it("결과 모양(accept)과 본문이 다르면 다른 열쇠", () => {
    const one = requestKey({ method: "GET", url: `${BASE}/rest/v1/exams`, accept: "application/vnd.pgrst.object+json", prefer: null, body: null });
    const many = requestKey({ method: "GET", url: `${BASE}/rest/v1/exams`, accept: "application/json", prefer: null, body: null });
    expect(one).not.toBe(many);
  });
});

describe("requestKind", () => {
  it("GET·HEAD와 읽기 전용 rpc만 읽기", () => {
    expect(requestKind("GET", `${BASE}/rest/v1/exams`)).toBe("read");
    expect(requestKind("HEAD", `${BASE}/rest/v1/attempts`)).toBe("read");
    expect(requestKind("POST", `${BASE}/rest/v1/rpc/current_subquestion`)).toBe("read");
  });

  it("쓰기·상태 함수·로그인은 막는다", () => {
    expect(requestKind("POST", `${BASE}/rest/v1/scores`)).toBe("write");
    expect(requestKind("PATCH", `${BASE}/rest/v1/exams?id=eq.1`)).toBe("write");
    expect(requestKind("POST", `${BASE}/rest/v1/rpc/change_exam_status`)).toBe("write");
    expect(requestKind("GET", `${BASE}/auth/v1/user`)).toBe("write");
  });
});

describe("빈 읽기와 막힌 쓰기", () => {
  it("한 줄을 바라면 PGRST116, 목록이면 빈 배열", () => {
    expect(emptyRead("application/vnd.pgrst.object+json").status).toBe(406);
    expect(emptyRead("application/json")).toMatchObject({ status: 200, body: "[]" });
  });

  it("쓰기는 403과 DEMO 코드", () => {
    expect(blockedWrite().status).toBe(403);
    expect(JSON.parse(blockedWrite().body).code).toBe("DEMO");
  });
});

describe("transformBody", () => {
  it("시험 목록에서 데모 시험만 남기고 제목·상태를 바꾼다", () => {
    const body = JSON.stringify([
      { id: DEMO_EXAM_ID, title: "옛 제목", status: "open" },
      { id: 999, title: "다른 시험", status: "grading" },
    ]);
    expect(JSON.parse(transformBody("/rest/v1/exams", body))).toEqual([{ id: DEMO_EXAM_ID, title: DEMO_EXAM_TITLE, status: "grading" }]);
  });

  it("다른 시험 한 줄은 null", () => {
    expect(transformBody("/rest/v1/exams", JSON.stringify({ id: 999, title: "다른 시험" }))).toBe("null");
  });

  it("다른 표에 엮여 온 시험 줄도 바꾼다", () => {
    const body = JSON.stringify([{ id: 5, exams: { id: DEMO_EXAM_ID, title: "옛 제목", status: "open" } }]);
    expect(JSON.parse(transformBody("/rest/v1/attempts", body))[0].exams).toEqual({ id: DEMO_EXAM_ID, title: DEMO_EXAM_TITLE, status: "grading" });
  });

  it("숨긴 응시는 뺀다", () => {
    const hidden = DEMO_HIDDEN_ATTEMPT_IDS[0];
    const body = JSON.stringify([{ id: hidden }, { id: -1 }]);
    expect(JSON.parse(transformBody("/rest/v1/attempts", body))).toEqual([{ id: -1 }]);
  });

  it("교수 이름은 데모 교수로", () => {
    expect(JSON.parse(transformBody("/rest/v1/professors", JSON.stringify({ name: "실제 이름" })))).toEqual({ name: DEMO_PROFESSOR_NAME });
  });

  it("JSON이 아니면 그대로", () => {
    expect(transformBody("/rest/v1/exams", "not json")).toBe("not json");
  });
});
