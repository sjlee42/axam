// B-1 학생 세션: 응시 코드로 들어오기, 요청마다 세션 확인 (서버 규칙 1·6)
// DB는 가짜 저장소로 바꿔 끼운다. 진짜 Supabase 연결(attempt-repo.ts)은 개발용 응시 코드로 따로 확인한다.
import { describe, expect, it } from "vitest";

import { signStudentCookie, verifyStudentCookie } from "./cookie";
import {
  createStudentSessions,
  StudentSessionError,
  type AttemptRecord,
  type AttemptRepo,
  type SessionProblem,
} from "./session-core";

const SECRET = "s".repeat(32);
const CODE = "58819FDFDB82";

function record(over: Partial<AttemptRecord> = {}): AttemptRecord {
  return {
    id: 1,
    examId: 10,
    examStatus: "open",
    accessCode: CODE,
    pseudonym: "DEV-01",
    status: "issued",
    sessionNo: 0,
    language: null,
    startedAt: null,
    followupStartedAt: null,
    durationMinutes: 60,
    extensionSeconds: [],
    ...over,
  };
}

/** 메모리 속 가짜 attempts. bumpSessionNo·changeStatus는 DB처럼 "지금 값이 from일 때만" 바꾼다. */
function fakeRepo(rows: AttemptRecord[], opts: { raceOnBump?: number } = {}) {
  let races = opts.raceOnBump ?? 0;
  const calls = { bump: 0, changeStatus: [] as string[] };
  const repo: AttemptRepo = {
    async findByCode(code) {
      const r = rows.find((x) => x.accessCode === code);
      return r ? { ...r } : null;
    },
    async findById(id) {
      const r = rows.find((x) => x.id === id);
      return r ? { ...r } : null;
    },
    async bumpSessionNo(id, from) {
      calls.bump++;
      const r = rows.find((x) => x.id === id)!;
      if (races > 0) {
        races--;
        r.sessionNo++; // 다른 브라우저가 먼저 들어옴
      }
      if (r.sessionNo !== from) return false;
      r.sessionNo = from + 1;
      return true;
    },
    async changeStatus(id, from, to) {
      calls.changeStatus.push(`${from}->${to}`);
      const r = rows.find((x) => x.id === id)!;
      if (r.status !== from) return false;
      r.status = to;
      return true;
    },
  };
  return { repo, rows, calls };
}

async function expectProblem(p: Promise<unknown>, problem: SessionProblem) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(StudentSessionError);
  expect((err as StudentSessionError).problem).toBe(problem);
}

describe("응시 코드로 들어오기", () => {
  it("없는 코드는 invalid_code", async () => {
    const { repo, calls } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    expect(await s.enter("AAAAAAAAAAAA")).toEqual({ ok: false, reason: "invalid_code" });
    expect(calls.bump).toBe(0);
  });

  it.each([[""], ["   "]])("빈 코드 %j는 DB를 보지 않고 invalid_code", async (code) => {
    const { repo, calls } = fakeRepo([record({ accessCode: "" })]);
    const s = createStudentSessions({ repo, secret: SECRET });
    expect(await s.enter(code)).toEqual({ ok: false, reason: "invalid_code" });
    expect(calls.bump).toBe(0);
  });

  it("앞뒤 공백·소문자로 넣어도 들어온다 (학생이 손으로 친다)", async () => {
    const { repo } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const res = await s.enter(`  ${CODE.toLowerCase()} `);
    expect(res.ok).toBe(true);
  });

  it.each([["draft"], ["checking"], ["ready"], ["grading"], ["graded"]] as const)(
    "시험이 %s이면 exam_closed이고 입장 번호를 올리지 않는다",
    async (examStatus) => {
      const { repo, rows, calls } = fakeRepo([record({ examStatus })]);
      const s = createStudentSessions({ repo, secret: SECRET });
      expect(await s.enter(CODE)).toEqual({ ok: false, reason: "exam_closed" });
      expect(rows[0].sessionNo).toBe(0);
      expect(calls.changeStatus).toEqual([]);
    },
  );

  it("이미 끝낸 응시는 completed이고 입장 번호를 올리지 않는다", async () => {
    const { repo, rows } = fakeRepo([record({ status: "completed", sessionNo: 2, language: "ko", startedAt: new Date() })]);
    const s = createStudentSessions({ repo, secret: SECRET });
    expect(await s.enter(CODE)).toEqual({ ok: false, reason: "completed" });
    expect(rows[0].sessionNo).toBe(2);
  });

  it("처음 들어오면 발급됨 → 입장함, 입장 번호 1, 쿠키에 (응시, 1)", async () => {
    const { repo, rows } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const res = await s.enter(CODE);
    if (!res.ok) throw new Error("expected ok");
    expect(rows[0].status).toBe("entered");
    expect(rows[0].sessionNo).toBe(1);
    expect(verifyStudentCookie(res.cookie, SECRET)).toEqual({ attemptId: 1, sessionNo: 1 });
  });

  it("다시 들어오면(이어 하기) 상태는 그대로, 입장 번호만 1 오른다", async () => {
    const started = new Date("2026-11-19T10:00:00Z");
    const { repo, rows, calls } = fakeRepo([record({ status: "in_progress", sessionNo: 3, language: "ko", startedAt: started })]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const res = await s.enter(CODE);
    if (!res.ok) throw new Error("expected ok");
    expect(rows[0].status).toBe("in_progress");
    expect(rows[0].sessionNo).toBe(4);
    expect(calls.changeStatus).toEqual([]);
    expect(verifyStudentCookie(res.cookie, SECRET)).toEqual({ attemptId: 1, sessionNo: 4 });
  });

  it("같은 순간 다른 브라우저가 먼저 입장 번호를 올렸으면 다시 읽어 그 다음 번호를 받는다", async () => {
    const { repo, rows } = fakeRepo([record({ status: "entered", sessionNo: 1 })], { raceOnBump: 1 });
    const s = createStudentSessions({ repo, secret: SECRET });
    const res = await s.enter(CODE);
    if (!res.ok) throw new Error("expected ok");
    expect(rows[0].sessionNo).toBe(3);
    expect(verifyStudentCookie(res.cookie, SECRET)).toEqual({ attemptId: 1, sessionNo: 3 });
  });

  it("경합이 계속되면 무한히 돌지 않고 오류를 낸다", async () => {
    const { repo } = fakeRepo([record({ status: "entered", sessionNo: 1 })], { raceOnBump: 100 });
    const s = createStudentSessions({ repo, secret: SECRET });
    await expect(s.enter(CODE)).rejects.toThrow();
  });
});

describe("요청마다 세션 확인", () => {
  it("쿠키가 없으면 no_session", async () => {
    const { repo } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    await expectProblem(s.resolve(undefined), "no_session");
  });

  it("서명이 틀린 쿠키는 no_session", async () => {
    const { repo } = fakeRepo([record({ status: "entered", sessionNo: 1 })]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const forged = signStudentCookie({ attemptId: 1, sessionNo: 1 }, "x".repeat(32));
    await expectProblem(s.resolve(forged), "no_session");
  });

  it("쿠키의 응시가 DB에 없으면 no_session", async () => {
    const { repo } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    await expectProblem(s.resolve(signStudentCookie({ attemptId: 99, sessionNo: 1 }, SECRET)), "no_session");
  });

  it("같은 코드로 다른 곳에서 들어오면 먼저 있던 브라우저는 replaced", async () => {
    const { repo } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const first = await s.enter(CODE);
    const second = await s.enter(CODE);
    if (!first.ok || !second.ok) throw new Error("expected ok");
    await expectProblem(s.resolve(first.cookie), "replaced");
    expect((await s.resolve(second.cookie)).sessionNo).toBe(2);
  });

  it("들어온 뒤 시험이 응시 중이 아니게 되면 exam_closed", async () => {
    const { repo, rows } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const res = await s.enter(CODE);
    if (!res.ok) throw new Error("expected ok");
    rows[0].examStatus = "grading";
    await expectProblem(s.resolve(res.cookie), "exam_closed");
  });

  it("응시 번호는 쿠키에서 오고, DB의 지금 값으로 세션을 채운다", async () => {
    const { repo, rows } = fakeRepo([record(), record({ id: 2, accessCode: "B592FA7A8264", pseudonym: "DEV-03" })]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const res = await s.enter("B592FA7A8264");
    if (!res.ok) throw new Error("expected ok");
    rows[1].language = "zh";
    const session = await s.resolve(res.cookie);
    expect(session).toMatchObject({ attemptId: 2, examId: 10, pseudonym: "DEV-03", status: "entered", language: "zh", sessionNo: 1 });
  });

  it("시작 전(입장함)에는 마감이 없다", async () => {
    const { repo } = fakeRepo([record()]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const res = await s.enter(CODE);
    if (!res.ok) throw new Error("expected ok");
    expect((await s.resolve(res.cookie)).deadline).toBeNull();
  });

  it("응시 중이면 마감 = 시작 + 시험 시간 + 연장 합 (음수 연장도 더한다)", async () => {
    const started = new Date("2026-11-19T10:00:00Z");
    const { repo } = fakeRepo([
      record({ status: "in_progress", sessionNo: 1, language: "ko", startedAt: started, extensionSeconds: [300, -60] }),
    ]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const session = await s.resolve(signStudentCookie({ attemptId: 1, sessionNo: 1 }, SECRET));
    expect(session.deadline).toEqual(new Date("2026-11-19T11:04:00Z"));
    expect(session.startedAt).toEqual(started);
  });

  it("확인 질문 중이면 응시 마감은 없다 (확인 질문 마감은 따로 계산한다)", async () => {
    const started = new Date("2026-11-19T10:00:00Z");
    const followup = new Date("2026-11-19T11:00:00Z");
    const { repo } = fakeRepo([
      record({ status: "followup", sessionNo: 1, language: "ko", startedAt: started, followupStartedAt: followup }),
    ]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const session = await s.resolve(signStudentCookie({ attemptId: 1, sessionNo: 1 }, SECRET));
    expect(session.deadline).toBeNull();
    expect(session.followupStartedAt).toEqual(followup);
  });

  it("끝낸 응시도 세션은 돌려준다 (끝난 화면을 보여 줘야 한다)", async () => {
    const { repo } = fakeRepo([record({ status: "completed", sessionNo: 1, language: "ko", startedAt: new Date() })]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const session = await s.resolve(signStudentCookie({ attemptId: 1, sessionNo: 1 }, SECRET));
    expect(session.status).toBe("completed");
  });

  it("세션 정보에는 응시 코드가 없다", async () => {
    const { repo } = fakeRepo([record({ status: "entered", sessionNo: 1 })]);
    const s = createStudentSessions({ repo, secret: SECRET });
    const session = await s.resolve(signStudentCookie({ attemptId: 1, sessionNo: 1 }, SECRET));
    expect(JSON.stringify(session)).not.toContain(CODE);
  });
});
