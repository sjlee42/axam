// B-3 제출: ① 상태 함수로 확인 질문 중 → ② 최근 답안 줄을 읽어 문장으로 나눠 한 번에 넣기 (데이터구조 "제출 처리 순서")
// ②에서 멈춰도 다시 돌리면 끝까지 간다. 시간이 끝나면 서버가 자동 제출한다.
import { describe, expect, it } from "vitest";

import { DEADLINE_GRACE_SECONDS } from "../rules";
import type { StudentSession } from "./session-core";
import { autoSubmitIfExpired, submitCore, type SubmitRepo } from "./submit-core";

const DEADLINE = new Date("2026-11-19T11:00:00Z");

function session(over: Partial<StudentSession> = {}): StudentSession {
  return {
    attemptId: 1,
    examId: 10,
    sessionNo: 1,
    pseudonym: "DEV-01",
    status: "in_progress",
    language: "ko",
    startedAt: new Date("2026-11-19T10:00:00Z"),
    followupStartedAt: null,
    deadline: DEADLINE,
    ...over,
  };
}

function fakeRepo(opts: { status?: string; already?: boolean; duplicate?: boolean } = {}) {
  const log: string[] = [];
  let status = opts.status ?? "in_progress";
  let split = opts.already ?? false;
  const inserted: { answerId: number; position: number; body: string }[][] = [];
  const repo: SubmitRepo = {
    async changeStatus(_id, from, to, actor) {
      log.push(`changeStatus:${from}->${to}:${actor}`);
      if (status !== from) return false;
      status = to;
      return true;
    },
    async hasAnswerSentences() {
      log.push("hasAnswerSentences");
      return split;
    },
    async latestBodies() {
      log.push("latestBodies");
      return [
        { answerId: 11, body: "첫 문장. 둘째 문장." },
        { answerId: 12, body: null }, // 빈 답안
        { answerId: 13, body: "  " },
      ];
    },
    async insertSentences(rows) {
      log.push("insertSentences");
      if (opts.duplicate) return "duplicate";
      inserted.push(rows);
      split = true;
      return "ok";
    },
  };
  return { repo, log, inserted };
}

describe("제출", () => {
  it("상태를 먼저 바꾸고(답안 잠금), 그 뒤에 최근 답안을 읽어 그 응시의 문장을 한 번에 넣는다", async () => {
    const { repo, log, inserted } = fakeRepo();
    expect(await submitCore(session(), "student", repo)).toEqual({ ok: true });
    expect(log).toEqual(["changeStatus:in_progress->followup:student", "hasAnswerSentences", "latestBodies", "insertSentences"]);
    expect(inserted).toEqual([
      [
        { answerId: 11, position: 1, body: "첫 문장." },
        { answerId: 11, position: 2, body: "둘째 문장." },
      ],
    ]);
  });

  it("빈 답안에는 문장이 없다 (문장이 하나도 없으면 넣지 않는다)", async () => {
    const { repo, log } = fakeRepo();
    repo.latestBodies = async () => [{ answerId: 12, body: null }];
    expect(await submitCore(session(), "student", repo)).toEqual({ ok: true });
    expect(log).not.toContain("insertSentences");
  });

  it("다른 탭·시간 끝이 먼저 제출했으면(상태 함수 false) 문장 나누기만 이어서 한다", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await submitCore(session(), "student", repo)).toEqual({ ok: true });
    expect(log).toContain("insertSentences");
  });

  it("이미 확인 질문 중(문장 나누기에서 멈췄던 응시)이면 나누기만 다시 한다", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await submitCore(session({ status: "followup" }), "system", repo)).toEqual({ ok: true });
    expect(log).toEqual(["hasAnswerSentences", "latestBodies", "insertSentences"]);
  });

  it("이미 문장이 들어가 있으면 다시 넣지 않는다", async () => {
    const { repo, log } = fakeRepo({ status: "followup", already: true });
    expect(await submitCore(session({ status: "followup" }), "student", repo)).toEqual({ ok: true });
    expect(log).toEqual(["hasAnswerSentences"]);
  });

  it("같은 순간 다른 요청이 먼저 문장을 넣었으면(중복) 그대로 ok", async () => {
    const { repo } = fakeRepo({ duplicate: true });
    expect(await submitCore(session(), "student", repo)).toEqual({ ok: true });
  });

  it.each([["issued"], ["entered"]] as const)("%s에서는 제출할 수 없다", async (status) => {
    const { repo, log } = fakeRepo({ status });
    expect(await submitCore(session({ status, startedAt: null, deadline: null }), "student", repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });

  it.each([["translation_check"], ["completed"]] as const)("%s는 이미 끝난 제출이라 아무것도 하지 않고 ok", async (status) => {
    const { repo, log } = fakeRepo({ status });
    expect(await submitCore(session({ status }), "student", repo)).toEqual({ ok: true });
    expect(log).toEqual([]);
  });
});

describe("시간 끝 자동 제출", () => {
  it("마감 + 여유 15초가 지나 응시 중이면 서버(system)가 제출한다", async () => {
    const { repo, log } = fakeRepo();
    const late = new Date(DEADLINE.getTime() + (DEADLINE_GRACE_SECONDS + 1) * 1000);
    expect(await autoSubmitIfExpired(session(), late, repo)).toBe(true);
    expect(log[0]).toBe("changeStatus:in_progress->followup:system");
  });

  it("여유 15초 안이면 아직 제출하지 않는다 (마지막 자동 저장이 도착할 몫)", async () => {
    const { repo, log } = fakeRepo();
    const inGrace = new Date(DEADLINE.getTime() + DEADLINE_GRACE_SECONDS * 1000);
    expect(await autoSubmitIfExpired(session(), inGrace, repo)).toBe(false);
    expect(log).toEqual([]);
  });

  it("응시 중이 아니면 아무것도 하지 않는다", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await autoSubmitIfExpired(session({ status: "followup" }), new Date("2026-11-19T12:00:00Z"), repo)).toBe(false);
    expect(log).toEqual([]);
  });
});
