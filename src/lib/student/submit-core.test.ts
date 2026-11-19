// B-3 제출: ① 상태 함수로 확인 질문 중 → ② 최근 답안 줄을 읽어 문장으로 나눠 한 번에 넣기 (데이터구조 "제출 처리 순서")
// ②에서 멈춰도 다시 돌리면 끝까지 간다. 시간이 끝나면 서버가 자동 제출한다.
import { describe, expect, it } from "vitest";

import { DEADLINE_GRACE_SECONDS, FOLLOWUP_MINUTES } from "../rules";
import type { StudentSession } from "./session-core";
import {
  catchUpSubmission,
  submitCore,
  submitFollowupCore,
  submitFollowupOnTimeUpCore,
  submitOnTimeUpCore,
  type SubmitRepo,
} from "./submit-core";

const DEADLINE = new Date("2026-11-19T11:00:00Z");
const FOLLOWUP_START = new Date("2026-11-19T11:01:00Z");
const FOLLOWUP_END = new Date(FOLLOWUP_START.getTime() + FOLLOWUP_MINUTES * 60_000);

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

/** 확인 질문이 준비되어 10분이 시작된 응시. */
const followupSession = (over: Partial<StudentSession> = {}) =>
  session({ status: "followup", deadline: null, followupStartedAt: FOLLOWUP_START, ...over });

function fakeRepo(opts: { status?: string; already?: boolean; followupAlready?: boolean; duplicate?: boolean } = {}) {
  const log: string[] = [];
  let status = opts.status ?? "in_progress";
  const split = { answer: opts.already ?? false, followup: opts.followupAlready ?? false };
  const inserted: { answerId: number; isFollowup: boolean; position: number; body: string }[][] = [];
  const repo: SubmitRepo = {
    async changeStatus(id, from, to, actor) {
      log.push(`changeStatus#${id}:${from}->${to}:${actor}`);
      if (status !== from) return false;
      status = to;
      return true;
    },
    async hasAnswerSentences(id, isFollowup) {
      log.push(`hasAnswerSentences#${id}${isFollowup ? ":followup" : ""}`);
      return isFollowup ? split.followup : split.answer;
    },
    async latestBodies(id, isFollowup) {
      log.push(`latestBodies#${id}${isFollowup ? ":followup" : ""}`);
      if (isFollowup) return [{ answerId: 11, body: "확인 답. 둘째." }, { answerId: 12, body: null }];
      return [
        { answerId: 11, body: "첫 문장. 둘째 문장." },
        { answerId: 12, body: null }, // 빈 답안
        { answerId: 13, body: "  " },
        { answerId: 14, body: "다른 칸의 문장." },
      ];
    },
    async insertSentences(rows) {
      log.push("insertSentences");
      if (opts.duplicate) return "duplicate";
      inserted.push(rows);
      if (rows[0].isFollowup) split.followup = true;
      else split.answer = true;
      return "ok";
    },
  };
  return { repo, log, inserted };
}

describe("제출", () => {
  it("상태를 먼저 바꾸고(답안 잠금), 그 뒤에 최근 답안을 읽어 그 응시의 문장을 한 번에 넣는다", async () => {
    const { repo, log, inserted } = fakeRepo();
    expect(await submitCore(session(), "student", repo)).toEqual({ ok: true });
    expect(log).toEqual(["changeStatus#1:in_progress->followup:student", "hasAnswerSentences#1", "latestBodies#1", "insertSentences"]);
    // 문장 순서는 칸마다 1부터 센다.
    expect(inserted).toEqual([
      [
        { answerId: 11, isFollowup: false, position: 1, body: "첫 문장." },
        { answerId: 11, isFollowup: false, position: 2, body: "둘째 문장." },
        { answerId: 14, isFollowup: false, position: 1, body: "다른 칸의 문장." },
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
    expect(log).toEqual(["hasAnswerSentences#1", "latestBodies#1", "insertSentences"]);
  });

  it("이미 문장이 들어가 있으면 다시 넣지 않는다", async () => {
    const { repo, log } = fakeRepo({ status: "followup", already: true });
    expect(await submitCore(session({ status: "followup" }), "student", repo)).toEqual({ ok: true });
    expect(log).toEqual(["hasAnswerSentences#1"]);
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

describe("다시 들어올 때 제출 마저 하기", () => {
  it("마감 + 여유 15초가 지나 응시 중이면 서버(system)가 제출한다", async () => {
    const { repo, log } = fakeRepo();
    const late = new Date(DEADLINE.getTime() + (DEADLINE_GRACE_SECONDS + 1) * 1000);
    expect(await catchUpSubmission(session(), late, repo)).toBe(true);
    expect(log[0]).toBe("changeStatus#1:in_progress->followup:system");
  });

  it("여유 15초 안이면 아직 제출하지 않는다 (마지막 자동 저장이 도착할 몫)", async () => {
    const { repo, log } = fakeRepo();
    const inGrace = new Date(DEADLINE.getTime() + DEADLINE_GRACE_SECONDS * 1000);
    expect(await catchUpSubmission(session(), inGrace, repo)).toBe(false);
    expect(log).toEqual([]);
  });

  it("확인 질문 중인데 문장 나누기에서 멈췄던 응시는 나누기를 마저 한다 (상태는 그대로)", async () => {
    const { repo, log, inserted } = fakeRepo({ status: "followup" });
    expect(await catchUpSubmission(session({ status: "followup" }), new Date("2026-11-19T12:00:00Z"), repo)).toBe(false);
    expect(log).not.toContainEqual(expect.stringContaining("changeStatus"));
    expect(inserted).toHaveLength(1);
  });

  it("확인 질문 중이고 문장이 이미 있으면 확인만 하고 끝", async () => {
    const { repo, log } = fakeRepo({ status: "followup", already: true });
    expect(await catchUpSubmission(session({ status: "followup" }), new Date("2026-11-19T12:00:00Z"), repo)).toBe(false);
    expect(log).toEqual(["hasAnswerSentences#1"]);
  });

  it("입장 단계에서는 아무것도 하지 않는다", async () => {
    const { repo, log } = fakeRepo({ status: "entered" });
    expect(await catchUpSubmission(session({ status: "entered" }), new Date("2026-11-19T12:00:00Z"), repo)).toBe(false);
    expect(log).toEqual([]);
  });

  it("확인 질문 시작 + 10분 + 여유 15초가 지나 아직 확인 질문 중이면 서버(system)가 확인 답을 제출한다", async () => {
    const { repo, log } = fakeRepo({ status: "followup", already: true });
    const late = new Date(FOLLOWUP_START.getTime() + FOLLOWUP_MINUTES * 60_000 + (DEADLINE_GRACE_SECONDS + 1) * 1000);
    expect(await catchUpSubmission(followupSession(), late, repo)).toBe(true);
    expect(log).toContain("changeStatus#1:followup->completed:system");
  });

  it("확인 질문 마감 + 여유 안이면 확인 답을 제출하지 않는다", async () => {
    const { repo, log } = fakeRepo({ status: "followup", already: true });
    const inGrace = new Date(FOLLOWUP_START.getTime() + FOLLOWUP_MINUTES * 60_000 + DEADLINE_GRACE_SECONDS * 1000);
    expect(await catchUpSubmission(followupSession(), inGrace, repo)).toBe(false);
    expect(log).not.toContainEqual(expect.stringContaining("changeStatus"));
  });

  it("확인 질문이 아직 준비되지 않았으면(10분 시작 전) 시간으로 제출하지 않는다", async () => {
    const { repo, log } = fakeRepo({ status: "followup", already: true });
    expect(await catchUpSubmission(session({ status: "followup" }), new Date("2026-11-20T12:00:00Z"), repo)).toBe(false);
    expect(log).not.toContainEqual(expect.stringContaining("changeStatus"));
  });

  it.each([["translation_check"], ["completed"]] as const)("%s인데 확인 답 문장 나누기에서 멈췄으면 마저 한다", async (status) => {
    const { repo, inserted } = fakeRepo({ status });
    expect(await catchUpSubmission(followupSession({ status }), new Date("2026-11-19T12:00:00Z"), repo)).toBe(false);
    expect(inserted).toEqual([
      [
        { answerId: 11, isFollowup: true, position: 1, body: "확인 답." },
        { answerId: 11, isFollowup: true, position: 2, body: "둘째." },
      ],
    ]);
  });
});

describe("시간 끝 제출 (화면 타이머가 0)", () => {
  it("서버 시각으로 아직 마감 전이면 거부한다 (브라우저 시계를 믿지 않는다)", async () => {
    const { repo, log } = fakeRepo();
    const early = new Date(DEADLINE.getTime() - 1);
    expect(await submitOnTimeUpCore(session(), early, repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });

  it.each([
    ["마감 정각", 0],
    ["마감 뒤 5초", 5_000],
    ["마감 뒤 15초 정각", 15_000],
  ])("%s이면 아직 제출하지 않는다: 15초 여유 안에 늦게 온 마지막 저장을 DB가 받아야 한다", async (_name, after) => {
    const { repo, log } = fakeRepo();
    expect(await submitOnTimeUpCore(session(), new Date(DEADLINE.getTime() + after), repo)).toEqual({ ok: false, reason: "in_grace" });
    expect(log).toEqual([]);
  });

  it("마감 + 15초가 지나면 서버(system)가 제출한다", async () => {
    const { repo, log } = fakeRepo();
    expect(await submitOnTimeUpCore(session(), new Date(DEADLINE.getTime() + 15_001), repo)).toEqual({ ok: true });
    expect(log[0]).toBe("changeStatus#1:in_progress->followup:system");
  });

  it("이미 제출된 응시(마감 없음)는 나누기만 마저 하고 ok", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await submitOnTimeUpCore(session({ status: "followup", deadline: null }), DEADLINE, repo)).toEqual({ ok: true });
    expect(log[0]).toBe("hasAnswerSentences#1");
  });
});

describe("확인 답 제출 (버튼)", () => {
  it("상태를 먼저 바꾸고(확인 답 잠금), 그 뒤 최근 확인 답을 문장으로 나눈다. 한국어 응시는 완료로", async () => {
    const { repo, log, inserted } = fakeRepo({ status: "followup" });
    expect(await submitFollowupCore(followupSession(), "student", repo)).toEqual({ ok: true });
    expect(log).toEqual([
      "changeStatus#1:followup->completed:student",
      "hasAnswerSentences#1:followup",
      "latestBodies#1:followup",
      "insertSentences",
    ]);
    expect(inserted[0].every((r) => r.isFollowup)).toBe(true);
  });

  it.each([["en"], ["zh"]] as const)("외국어(%s) 응시는 번역 확인으로 간다 (FRD 3절)", async (language) => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await submitFollowupCore(followupSession({ language }), "student", repo)).toEqual({ ok: true });
    expect(log[0]).toBe("changeStatus#1:followup->translation_check:student");
  });

  it("확인 질문이 아직 준비되지 않았으면(10분 시작 전) 제출할 수 없다", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await submitFollowupCore(session({ status: "followup" }), "student", repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });

  it.each([["translation_check"], ["completed"]] as const)("이미 끝났으면(%s) 문장 나누기만 이어서 하고 ok", async (status) => {
    const { repo, log } = fakeRepo({ status, followupAlready: true });
    expect(await submitFollowupCore(followupSession({ status }), "student", repo)).toEqual({ ok: true });
    expect(log).toEqual(["hasAnswerSentences#1:followup"]);
  });

  it.each([["issued"], ["entered"], ["in_progress"]] as const)("%s에서는 확인 답을 제출할 수 없다", async (status) => {
    const { repo, log } = fakeRepo({ status });
    expect(await submitFollowupCore(session({ status }), "student", repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });
});

describe("확인 답 시간 끝 제출 (화면 타이머가 0)", () => {
  it("서버 시각으로 아직 10분 전이면 거부한다", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await submitFollowupOnTimeUpCore(followupSession(), new Date(FOLLOWUP_END.getTime() - 1), repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });

  it("10분 정각부터 15초 동안은 아직 제출하지 않는다 (늦게 온 마지막 확인 답 저장을 받으려고)", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    for (const after of [0, 15_000]) {
      expect(await submitFollowupOnTimeUpCore(followupSession(), new Date(FOLLOWUP_END.getTime() + after), repo)).toEqual({ ok: false, reason: "in_grace" });
    }
    expect(log).toEqual([]);
  });

  it("10분 + 15초가 지나면 서버(system)가 제출한다", async () => {
    const { repo, log } = fakeRepo({ status: "followup" });
    expect(await submitFollowupOnTimeUpCore(followupSession(), new Date(FOLLOWUP_END.getTime() + 15_001), repo)).toEqual({ ok: true });
    expect(log[0]).toBe("changeStatus#1:followup->completed:system");
  });
});
