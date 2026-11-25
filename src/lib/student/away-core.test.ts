// 창 벗어남 기록: 받는 입력, 단계, 단계마다 함께 적는 것(소문항 / 회차), DB가 거절할 때.
import { describe, expect, it } from "vitest";

import { recordAwayCore, type AwayRepo, type AwayRow } from "./away-core";
import type { StudentSession } from "./session-core";

const session = (status: StudentSession["status"]): StudentSession => ({
  attemptId: 7,
  examId: 3,
  sessionNo: 1,
  pseudonym: "S-AAAAAA",
  status,
  language: "ko",
  startedAt: new Date(0),
  followupStartedAt: null,
  deadline: null,
});

function repo(result: "ok" | "refused" | "wrong_stage" = "ok") {
  const rows: AwayRow[] = [];
  const r: AwayRepo = {
    async insertAwayEvent(row) {
      rows.push(row);
      return result;
    },
  };
  return { r, rows };
}

describe("창 벗어남 기록", () => {
  it("응시 중에는 쓰던 소문항을 적고 회차는 버린다", async () => {
    const { r, rows } = repo();
    expect(await recordAwayCore(session("in_progress"), { kind: "leave", subquestionId: 12, round: 2 }, r)).toEqual({ ok: true });
    expect(rows).toEqual([{ attemptId: 7, kind: "leave", stage: "in_progress", subquestionId: 12, followupRound: null }]);
  });

  it("확인 질문 중에는 회차를 적고 소문항은 버린다", async () => {
    const { r, rows } = repo();
    expect(await recordAwayCore(session("followup"), { kind: "return", subquestionId: 12, round: 3 }, r)).toEqual({ ok: true });
    expect(rows).toEqual([{ attemptId: 7, kind: "return", stage: "followup", subquestionId: null, followupRound: 3 }]);
  });

  it("소문항·회차가 없어도 받는다", async () => {
    const { r, rows } = repo();
    expect(await recordAwayCore(session("in_progress"), { kind: "leave" }, r)).toEqual({ ok: true });
    expect(rows[0]).toMatchObject({ subquestionId: null, followupRound: null });
  });

  it("틀린 입력은 DB에 가지 않는다", async () => {
    const { r, rows } = repo();
    for (const bad of [null, "leave", { kind: "away" }, { kind: "leave", subquestionId: -1 }, { kind: "leave", subquestionId: 1.5 }, { kind: "leave", round: 4 }, { kind: "leave", round: "1" }]) {
      expect(await recordAwayCore(session("in_progress"), bad, r)).toEqual({ ok: false, reason: "invalid_input" });
    }
    expect(rows).toHaveLength(0);
  });

  it("응시 중·확인 질문 중이 아니면 적지 않는다", async () => {
    for (const status of ["entered", "translation_check", "completed"] as const) {
      const { r, rows } = repo();
      expect(await recordAwayCore(session(status), { kind: "leave" }, r)).toEqual({ ok: false, reason: "wrong_stage" });
      expect(rows).toHaveLength(0);
    }
  });

  it("DB가 거절하면(상한 500줄·다른 시험의 소문항·단계) 그 이유를 돌려준다 (화면은 보지 않는다)", async () => {
    expect(await recordAwayCore(session("in_progress"), { kind: "leave" }, repo("refused").r)).toEqual({ ok: false, reason: "refused" });
    expect(await recordAwayCore(session("in_progress"), { kind: "leave" }, repo("wrong_stage").r)).toEqual({ ok: false, reason: "wrong_stage" });
  });
});
