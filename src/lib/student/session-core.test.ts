// B-1 학생 세션: 학번·이름·시험ID로 들어오기, 요청마다 세션 확인 (서버 규칙 1·6·7, FRD 6절 "입장")
// DB는 가짜 저장소로 바꿔 끼운다. 진짜 Supabase 연결(attempt-repo.ts)은 개발 DB에서 따로 확인한다.
import { describe, expect, it } from "vitest";

import { signStudentCookie, verifyStudentCookie } from "./cookie";
import {
  createStudentSessions,
  newPseudonym,
  sameName,
  StudentSessionError,
  type AttemptRecord,
  type AttemptRepo,
  type SessionProblem,
} from "./session-core";

type ExamStatus = AttemptRecord["examStatus"];

const SECRET = "s".repeat(32);
const EXAM_CODE = "Mgmt-2026";
const ME = { studentNo: "20260001", name: "김가천", examCode: EXAM_CODE };

function record(over: Partial<AttemptRecord> = {}): AttemptRecord {
  return {
    id: 1,
    examId: 10,
    examStatus: "open",
    pseudonym: "S-AAAAAA",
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

type Identity = { attemptId: number; examId: number; studentNo: string; name: string | null };

/**
 * 메모리 속 가짜 exams·attempts·attempt_identities. bumpSessionNo·changeStatus는 DB처럼 "지금 값이 from일 때만" 바꾼다.
 * createAttempt는 DB처럼 (시험, 학번)·(시험, 가명)이 겹치면 아무것도 넣지 않는다.
 * raceOnCreate: 처음 n번은 만들기 직전에 다른 곳에서 같은 학번(이름 김가천)이 먼저 들어온 것처럼 한다.
 */
function fakeRepo(
  rows: AttemptRecord[],
  identities: Identity[] = [],
  opts: { examStatus?: ExamStatus; raceOnBump?: number; raceOnCreate?: number; pseudonymTaken?: number } = {},
) {
  let races = opts.raceOnBump ?? 0;
  let createRaces = opts.raceOnCreate ?? 0;
  let pseudonymTaken = opts.pseudonymTaken ?? 0;
  const exam = { id: 10, code: EXAM_CODE, status: opts.examStatus ?? ("open" as ExamStatus) };
  const calls = { bump: 0, changeStatus: [] as string[], findExam: 0, create: 0 };
  const insert = (examId: number, pseudonym: string, studentNo: string, name: string) => {
    const id = Math.max(0, ...rows.map((r) => r.id)) + 1;
    rows.push(record({ id, examId, examStatus: exam.status, pseudonym }));
    identities.push({ attemptId: id, examId, studentNo, name });
    return id;
  };
  const repo: AttemptRepo = {
    async findExamByCode(code) {
      calls.findExam++;
      return code.toLowerCase() === exam.code.toLowerCase() ? { id: exam.id, status: exam.status } : null;
    },
    async findByStudent(examId, studentNo) {
      const i = identities.find((x) => x.examId === examId && x.studentNo === studentNo);
      return i ? { attemptId: i.attemptId, name: i.name } : null;
    },
    async createAttempt({ examId, pseudonym, studentNo, name }) {
      calls.create++;
      if (exam.status !== "open") return { ok: false, reason: "closed" };
      if (createRaces > 0) {
        createRaces--;
        insert(examId, "S-OTHER1", studentNo, "김가천"); // 같은 학번이 다른 곳에서 먼저 들어옴 (이름은 김가천)
      }
      if (identities.some((x) => x.examId === examId && x.studentNo === studentNo)) return { ok: false, reason: "student_taken" };
      if (pseudonymTaken > 0) {
        pseudonymTaken--;
        return { ok: false, reason: "pseudonym_taken" };
      }
      return { ok: true, attemptId: insert(examId, pseudonym, studentNo, name) };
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
  return { repo, rows, identities, calls, exam };
}

/** 고른 난수 대신 0, 1, 2, …를 돌려준다 (가명이 정해진다). */
function counter() {
  let n = 0;
  return (max: number) => n++ % max;
}

const sessions = (repo: AttemptRepo) => createStudentSessions({ repo, secret: SECRET, randomInt: counter() });

/** 이미 들어온 적이 있는 학생 (응시 1, 학번 20260001, 이름 김가천). */
function existing(over: Partial<AttemptRecord> = {}, name: string | null = "김가천") {
  return fakeRepo([record({ status: "entered", sessionNo: 1, ...over })], [{ attemptId: 1, examId: 10, studentNo: "20260001", name }]);
}

async function expectProblem(p: Promise<unknown>, problem: SessionProblem) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(StudentSessionError);
  expect((err as StudentSessionError).problem).toBe(problem);
}

describe("학번·이름·시험ID로 들어오기", () => {
  it("처음 들어오면 응시를 새로 만든다: 가명은 서버 난수, 학번·이름은 실명 대응표에만. 입장함, 입장 번호 1", async () => {
    const { repo, rows, identities } = fakeRepo([]);
    const res = await sessions(repo).enter(ME);
    if (!res.ok) throw new Error("expected ok");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ examId: 10, status: "entered", sessionNo: 1 });
    expect(rows[0].pseudonym).toMatch(/^S-[A-Z2-9]{6}$/);
    expect(JSON.stringify(rows[0])).not.toContain("20260001");
    expect(identities).toEqual([{ attemptId: rows[0].id, examId: 10, studentNo: "20260001", name: "김가천" }]);
    expect(verifyStudentCookie(res.cookie, SECRET)).toEqual({ attemptId: rows[0].id, sessionNo: 1 });
  });

  it("학번 앞뒤 공백·소문자, 시험ID 대소문자를 가리지 않는다 (손으로 친다). 학번은 대문자로 적는다", async () => {
    const { repo, identities } = fakeRepo([]);
    const res = await sessions(repo).enter({ studentNo: "  ab-12 ", name: " 김가천 ", examCode: " mgmt-2026 " });
    expect(res.ok).toBe(true);
    expect(identities[0]).toMatchObject({ studentNo: "AB-12", name: "김가천" });
  });

  it("같은 학번·이름으로 다시 들어오면(브라우저 꺼짐) 하던 응시를 이어 간다: 새로 만들지 않고 입장 번호만 1 오른다", async () => {
    const started = new Date("2026-11-19T10:00:00Z");
    const { repo, rows, calls } = existing({ status: "in_progress", sessionNo: 3, language: "ko", startedAt: started });
    const res = await sessions(repo).enter(ME);
    if (!res.ok) throw new Error("expected ok");
    expect(calls.create).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("in_progress");
    expect(rows[0].sessionNo).toBe(4);
    expect(calls.changeStatus).toEqual([]);
    expect(verifyStudentCookie(res.cookie, SECRET)).toEqual({ attemptId: 1, sessionNo: 4 });
  });

  it("이어 하기의 이름 비교는 앞뒤 공백·대소문자를 가리지 않는다", async () => {
    const { repo } = existing({}, "Kim Gachon");
    expect((await sessions(repo).enter({ ...ME, name: "  kim GACHON " })).ok).toBe(true);
    expect(sameName("Kim Gachon", "kim gachon")).toBe(true);
    expect(sameName("Kim Gachon", "Kim Gachan")).toBe(false);
  });

  it("학번은 같은데 이름이 다르면 name_mismatch: 들어오지 못하고 입장 번호도 그대로", async () => {
    const { repo, rows, calls } = existing();
    expect(await sessions(repo).enter({ ...ME, name: "이가천" })).toEqual({ ok: false, reason: "name_mismatch" });
    expect(rows[0].sessionNo).toBe(1);
    expect(calls.bump).toBe(0);
    expect(calls.create).toBe(0);
  });

  it("적힌 이름이 없는 예전 줄은 어떤 이름으로도 이어 가지 않는다", async () => {
    const { repo } = existing({}, null);
    expect(await sessions(repo).enter(ME)).toEqual({ ok: false, reason: "name_mismatch" });
  });

  it("이미 끝낸 응시는 completed이고 입장 번호를 올리지 않는다", async () => {
    const { repo, rows } = existing({ status: "completed", sessionNo: 2, language: "ko", startedAt: new Date() });
    expect(await sessions(repo).enter(ME)).toEqual({ ok: false, reason: "completed" });
    expect(rows[0].sessionNo).toBe(2);
  });

  it("시험이 응시 중(open)이 아니면 exam_closed이고 응시를 만들지 않는다", async () => {
    for (const examStatus of ["draft", "checking", "ready", "grading", "graded"] as const) {
      const { repo, rows, calls } = fakeRepo([], [], { examStatus });
      expect(await sessions(repo).enter(ME), examStatus).toEqual({ ok: false, reason: "exam_closed" });
      expect(rows, examStatus).toHaveLength(0);
      expect(calls.create, examStatus).toBe(0);
    }
  });

  it("확인과 만들기 사이에 시험이 닫히면(DB 함수가 null) exam_closed", async () => {
    const f = fakeRepo([]);
    const findExam = f.repo.findExamByCode;
    f.repo.findExamByCode = async (code) => {
      const r = await findExam(code);
      f.exam.status = "grading";
      return r;
    };
    expect(await sessions(f.repo).enter(ME)).toEqual({ ok: false, reason: "exam_closed" });
    expect(f.rows).toHaveLength(0);
  });

  it.each([[""], ["MGMT_2026"]])("시험ID 형식이 틀리면(%j) DB를 보지 않고 invalid_exam (형식 규칙은 exam-code.test.ts)", async (examCode) => {
    const { repo, calls } = fakeRepo([]);
    expect(await sessions(repo).enter({ ...ME, examCode })).toEqual({ ok: false, reason: "invalid_exam" });
    expect(calls.findExam).toBe(0);
  });

  it("없는 시험ID는 invalid_exam", async () => {
    const { repo, rows } = fakeRepo([]);
    expect(await sessions(repo).enter({ ...ME, examCode: "OTHER-1" })).toEqual({ ok: false, reason: "invalid_exam" });
    expect(rows).toHaveLength(0);
  });

  it.each([
    [{ studentNo: "", name: "김가천" }],
    [{ studentNo: "2026 0001", name: "김가천" }],
    [{ studentNo: "1".repeat(31), name: "김가천" }],
    [{ studentNo: "20260001", name: "   " }],
    [{ studentNo: "20260001", name: "가".repeat(51) }],
    [{ studentNo: 20260001, name: "김가천" }],
  ])("학번·이름이 비었거나 형식이 틀리면(%j) DB를 보지 않고 invalid_student", async (who) => {
    const { repo, calls } = fakeRepo([]);
    expect(await sessions(repo).enter({ ...who, examCode: EXAM_CODE })).toEqual({ ok: false, reason: "invalid_student" });
    expect(calls.findExam).toBe(0);
  });

  it("같은 학번이 동시에 들어와 만들기가 막히면(unique) 다시 읽어 그 응시를 이어 간다: 응시는 하나", async () => {
    const { repo, rows } = fakeRepo([], [], { raceOnCreate: 1 });
    const res = await sessions(repo).enter(ME);
    if (!res.ok) throw new Error("expected ok");
    expect(rows).toHaveLength(1);
    expect(verifyStudentCookie(res.cookie, SECRET)?.attemptId).toBe(rows[0].id);
  });

  it("동시에 들어온 쪽이 다른 이름이면 name_mismatch", async () => {
    const f = fakeRepo([], [], { raceOnCreate: 1 });
    const res = await sessions(f.repo).enter({ ...ME, name: "이가천" });
    expect(res).toEqual({ ok: false, reason: "name_mismatch" });
    expect(f.rows).toHaveLength(1);
  });

  it("가명이 우연히 겹치면 새 가명으로 다시 만든다", async () => {
    const { repo, rows, calls } = fakeRepo([], [], { pseudonymTaken: 1 });
    expect((await sessions(repo).enter(ME)).ok).toBe(true);
    expect(calls.create).toBe(2);
    expect(rows).toHaveLength(1);
  });

  it("다른 학번은 다른 응시가 된다", async () => {
    const { repo, rows } = fakeRepo([]);
    const s = sessions(repo);
    await s.enter(ME);
    await s.enter({ ...ME, studentNo: "20260002", name: "이가천" });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.pseudonym)).size).toBe(2);
  });

  it("같은 순간 다른 브라우저가 먼저 입장 번호를 올렸으면 다시 읽어 그 다음 번호를 받는다", async () => {
    const { repo, rows } = fakeRepo([record({ status: "entered", sessionNo: 1 })], [{ attemptId: 1, examId: 10, studentNo: "20260001", name: "김가천" }], { raceOnBump: 1 });
    const res = await sessions(repo).enter(ME);
    if (!res.ok) throw new Error("expected ok");
    expect(rows[0].sessionNo).toBe(3);
    expect(verifyStudentCookie(res.cookie, SECRET)).toEqual({ attemptId: 1, sessionNo: 3 });
  });

  it("경합이 계속되면 무한히 돌지 않고 오류를 낸다", async () => {
    const { repo } = fakeRepo([record({ status: "entered", sessionNo: 1 })], [{ attemptId: 1, examId: 10, studentNo: "20260001", name: "김가천" }], { raceOnBump: 100 });
    await expect(sessions(repo).enter(ME)).rejects.toThrow();
  });

  it("가명은 S- + 헷갈리는 글자 없는 6자", () => {
    expect(newPseudonym(() => 0)).toBe("S-AAAAAA");
    expect(newPseudonym(counter())).toMatch(/^S-[A-HJKMNP-Z2-9]{6}$/);
  });
});

describe("요청마다 세션 확인", () => {
  it("쿠키가 없으면 no_session", async () => {
    const { repo } = fakeRepo([record()]);
    const s = sessions(repo);
    await expectProblem(s.resolve(undefined), "no_session");
  });

  it("서명이 틀린 쿠키는 no_session", async () => {
    const { repo } = fakeRepo([record({ status: "entered", sessionNo: 1 })]);
    const s = sessions(repo);
    const forged = signStudentCookie({ attemptId: 1, sessionNo: 1 }, "x".repeat(32));
    await expectProblem(s.resolve(forged), "no_session");
  });

  it("쿠키의 응시가 DB에 없으면 no_session", async () => {
    const { repo } = fakeRepo([record()]);
    const s = sessions(repo);
    await expectProblem(s.resolve(signStudentCookie({ attemptId: 99, sessionNo: 1 }, SECRET)), "no_session");
  });

  it("같은 학번·이름으로 다른 곳에서 들어오면 먼저 있던 브라우저는 replaced", async () => {
    const { repo } = fakeRepo([]);
    const s = sessions(repo);
    const first = await s.enter(ME);
    const second = await s.enter(ME);
    if (!first.ok || !second.ok) throw new Error("expected ok");
    await expectProblem(s.resolve(first.cookie), "replaced");
    expect((await s.resolve(second.cookie)).sessionNo).toBe(2);
  });

  it("들어온 뒤 시험이 응시 중이 아니게 되면 exam_closed", async () => {
    const { repo, rows } = fakeRepo([]);
    const s = sessions(repo);
    const res = await s.enter(ME);
    if (!res.ok) throw new Error("expected ok");
    rows[0].examStatus = "grading";
    await expectProblem(s.resolve(res.cookie), "exam_closed");
  });

  it("응시 번호는 쿠키에서 오고, DB의 지금 값으로 세션을 채운다", async () => {
    const { repo, rows } = fakeRepo(
      [record(), record({ id: 2, pseudonym: "DEV-03" })],
      [
        { attemptId: 1, examId: 10, studentNo: "20260001", name: "김가천" },
        { attemptId: 2, examId: 10, studentNo: "20260002", name: "이가천" },
      ],
    );
    const s = sessions(repo);
    const res = await s.enter({ studentNo: "20260002", name: "이가천", examCode: EXAM_CODE });
    if (!res.ok) throw new Error("expected ok");
    rows[1].language = "zh";
    const session = await s.resolve(res.cookie);
    expect(session).toMatchObject({ attemptId: 2, examId: 10, pseudonym: "DEV-03", status: "entered", language: "zh", sessionNo: 1 });
  });

  it("시작 전(입장함)에는 마감이 없다", async () => {
    const { repo } = fakeRepo([]);
    const s = sessions(repo);
    const res = await s.enter(ME);
    if (!res.ok) throw new Error("expected ok");
    expect((await s.resolve(res.cookie)).deadline).toBeNull();
  });

  it("응시 중이면 마감 = 시작 + 시험 시간 + 연장 합 (음수 연장도 더한다)", async () => {
    const started = new Date("2026-11-19T10:00:00Z");
    const { repo } = fakeRepo([
      record({ status: "in_progress", sessionNo: 1, language: "ko", startedAt: started, extensionSeconds: [300, -60] }),
    ]);
    const s = sessions(repo);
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
    const s = sessions(repo);
    const session = await s.resolve(signStudentCookie({ attemptId: 1, sessionNo: 1 }, SECRET));
    expect(session.deadline).toBeNull();
    expect(session.followupStartedAt).toEqual(followup);
  });

  it("끝낸 응시도 세션은 돌려준다 (끝난 화면을 보여 줘야 한다)", async () => {
    const { repo } = fakeRepo([record({ status: "completed", sessionNo: 1, language: "ko", startedAt: new Date() })]);
    const s = sessions(repo);
    const session = await s.resolve(signStudentCookie({ attemptId: 1, sessionNo: 1 }, SECRET));
    expect(session.status).toBe("completed");
  });

  it("세션 정보에는 학번·이름이 없다", async () => {
    const { repo } = fakeRepo([]);
    const s = sessions(repo);
    const res = await s.enter(ME);
    if (!res.ok) throw new Error("expected ok");
    const session = await s.resolve(res.cookie);
    expect(JSON.stringify(session)).not.toContain(ME.studentNo);
    expect(JSON.stringify(session)).not.toContain(ME.name);
  });
});
