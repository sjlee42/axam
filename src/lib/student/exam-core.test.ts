// 응시: 언어 고르기 → 안내 확인(응시 시작) → 답안 자동 저장 → 화면 내용
// DB는 가짜 저장소. 세션(응시 번호)은 쿠키에서 온 것만 받는다: 함수 매개값에는 소문항 번호뿐이다.
import { describe, expect, it } from "vitest";

import { DEADLINE_GRACE_SECONDS } from "../rules";
import {
  buildExamView,
  chooseLanguageCore,
  MAX_ANSWER_CHARS,
  saveAnswerCore,
  startExamCore,
  submitSubquestionCore,
  type ExamContent,
  type ExamRepo,
} from "./exam-core";
import { NOT_SEQUENTIAL, type SequenceGate } from "./sequential";
import type { StudentSession } from "./session-core";
import type { SubmitRepo } from "./submit-core";

const STARTED = new Date("2026-11-19T10:00:00Z");
const DEADLINE = new Date("2026-11-19T11:00:00Z");

function session(over: Partial<StudentSession> = {}): StudentSession {
  return {
    attemptId: 1,
    examId: 10,
    sessionNo: 1,
    pseudonym: "DEV-01",
    status: "entered",
    language: null,
    startedAt: null,
    followupStartedAt: null,
    deadline: null,
    ...over,
  };
}

const inProgress = (over: Partial<StudentSession> = {}) =>
  session({ status: "in_progress", language: "ko", startedAt: STARTED, deadline: DEADLINE, ...over });

type LockResult = Awaited<ReturnType<ExamRepo["lockSubquestion"]>>;

function fakeRepo(
  opts: {
    answers?: Record<number, string | null>;
    insertResult?: "ok" | "past_deadline" | "wrong_stage" | "subquestion_closed";
    offered?: ("en" | "zh")[];
    gate?: SequenceGate;
    lockResult?: LockResult;
  } = {},
) {
  const log: string[] = [];
  const revisions: { answerId: number; body: string; pasted: boolean }[] = [];
  let language: string | null = null;
  let status = "entered";
  const answers = opts.answers ?? { 101: null, 102: "이전 답" }; // 소문항 번호 → 최근 글
  const repo: ExamRepo = {
    async offeredLanguages() {
      return opts.offered ?? ["en", "zh"];
    },
    async setLanguage(attemptId, lang) {
      log.push(`setLanguage:${attemptId}:${lang}`);
      if (language !== null) return false;
      language = lang;
      return true;
    },
    async ensureAnswers(attemptId, examId) {
      log.push(`ensureAnswers:${attemptId}:${examId}`);
    },
    async changeStatus(attemptId, from, to) {
      log.push(`changeStatus:${attemptId}:${from}->${to}`);
      if (status !== from) return false;
      status = to;
      return true;
    },
    async findAnswer(attemptId, subquestionId) {
      log.push(`findAnswer:${attemptId}:${subquestionId}`);
      if (!(subquestionId in answers)) return null;
      return { answerId: subquestionId + 1000, latestBody: answers[subquestionId] };
    },
    async sequenceGate() {
      return opts.gate ?? NOT_SEQUENTIAL;
    },
    async lockSubquestion(attemptId, subquestionId) {
      log.push(`lockSubquestion:${attemptId}:${subquestionId}`);
      return opts.lockResult ?? "locked";
    },
    async insertRevision(answerId, body, pasted) {
      const r = opts.insertResult ?? "ok";
      if (r === "ok") revisions.push({ answerId, body, pasted });
      return r;
    },
    async loadExamContent() {
      throw new Error("not used");
    },
  };
  return { repo, log, revisions, setStatus: (s: string) => (status = s) };
}

describe("응시 언어 고르기", () => {
  it("입장함 + 아직 안 골랐으면 고른다", async () => {
    const { repo, log } = fakeRepo();
    expect(await chooseLanguageCore(session(), "zh", repo)).toEqual({ ok: true });
    expect(log).toEqual(["setLanguage:1:zh"]); // 응시 번호는 세션(쿠키)에서 온 값
  });

  it("이미 같은 언어를 골랐으면 그대로 ok (두 번 누름)", async () => {
    const { repo, log } = fakeRepo();
    expect(await chooseLanguageCore(session({ language: "en" }), "en", repo)).toEqual({ ok: true });
    expect(log).toEqual([]);
  });

  it("이미 다른 언어를 골랐으면 바꾸지 않는다 (고른 뒤에는 고정)", async () => {
    const { repo, log } = fakeRepo();
    expect(await chooseLanguageCore(session({ language: "en" }), "ko", repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });

  it("DB에서 이미 골라져 있으면(다른 탭) wrong_stage", async () => {
    const { repo } = fakeRepo();
    await chooseLanguageCore(session(), "ko", repo);
    expect(await chooseLanguageCore(session(), "en", repo)).toEqual({ ok: false, reason: "wrong_stage" });
  });

  it("시험이 내놓지 않는 외국어는 고르지 못한다 (서버가 다시 확인)", async () => {
    const { repo, log } = fakeRepo({ offered: ["en"] });
    expect(await chooseLanguageCore(session(), "zh", repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(log).toEqual([]);
  });

  it("외국어를 다 꺼도 한국어는 고를 수 있다", async () => {
    const { repo, log } = fakeRepo({ offered: [] });
    expect(await chooseLanguageCore(session(), "ko", repo)).toEqual({ ok: true });
    expect(log).toEqual(["setLanguage:1:ko"]);
  });

  it.each([["fr"], [""], ["KO"], [null]])("없는 언어 %j는 invalid_input", async (lang) => {
    const { repo, log } = fakeRepo();
    expect(await chooseLanguageCore(session(), lang as never, repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(log).toEqual([]);
  });
});

describe("안내 확인 → 응시 시작", () => {
  it("언어를 고르기 전에는 시작할 수 없다", async () => {
    const { repo, log } = fakeRepo();
    expect(await startExamCore(session(), repo)).toEqual({ ok: false, reason: "wrong_stage" });
    expect(log).toEqual([]);
  });

  it("답안 칸을 먼저 만들고 응시 중으로 바꾼다 (시작 시각은 상태 함수가 DB 시각으로 적는다)", async () => {
    const { repo, log } = fakeRepo();
    expect(await startExamCore(session({ language: "ko" }), repo)).toEqual({ ok: true });
    expect(log).toEqual(["ensureAnswers:1:10", "changeStatus:1:entered->in_progress"]);
  });

  it("다른 탭에서 먼저 시작했으면(상태 함수 false) 그대로 ok", async () => {
    const { repo, setStatus } = fakeRepo();
    setStatus("in_progress");
    expect(await startExamCore(session({ language: "ko" }), repo)).toEqual({ ok: true });
  });

  it("이미 응시 중이면 아무것도 하지 않고 ok", async () => {
    const { repo, log } = fakeRepo();
    expect(await startExamCore(inProgress(), repo)).toEqual({ ok: true });
    expect(log).toEqual([]);
  });
});

describe("답안 자동 저장", () => {
  const now = new Date("2026-11-19T10:30:00Z");

  it("응시 중이고 글이 바뀌었으면 한 줄 쌓는다 (붙여넣기 표시 포함)", async () => {
    const { repo, revisions } = fakeRepo();
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "새 답", pasted: true }, now, repo)).toEqual({ ok: true });
    expect(revisions).toEqual([{ answerId: 1101, body: "새 답", pasted: true }]);
  });

  it("답안 칸은 세션의 응시 번호와 요청의 소문항 번호로 찾는다", async () => {
    const { repo, log } = fakeRepo();
    await saveAnswerCore(inProgress({ attemptId: 42 }), { subquestionId: 101, body: "답", pasted: false }, new Date("2026-11-19T10:30:00Z"), repo);
    expect(log).toEqual(["findAnswer:42:101"]);
  });

  it("최근 글과 같고 붙여넣기도 아니면 쌓지 않는다", async () => {
    const { repo, revisions } = fakeRepo();
    expect(await saveAnswerCore(inProgress(), { subquestionId: 102, body: "이전 답", pasted: false }, now, repo)).toEqual({ ok: true });
    expect(revisions).toEqual([]);
  });

  it("빈 칸에 빈 글은 쌓지 않는다", async () => {
    const { repo, revisions } = fakeRepo();
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "", pasted: false }, now, repo)).toEqual({ ok: true });
    expect(revisions).toEqual([]);
  });

  it("마감 + 여유 15초 안은 받고, 넘으면 past_deadline (DB에 보내지도 않는다)", async () => {
    const { repo, revisions } = fakeRepo();
    const inGrace = new Date(DEADLINE.getTime() + DEADLINE_GRACE_SECONDS * 1000);
    const late = new Date(inGrace.getTime() + 1000);
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "막판", pasted: false }, inGrace, repo)).toEqual({ ok: true });
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "늦음", pasted: false }, late, repo)).toEqual({ ok: false, reason: "past_deadline" });
    expect(revisions.map((r) => r.body)).toEqual(["막판"]);
  });

  it("이 응시의 답안 칸이 아닌 소문항(다른 시험)은 unknown_subquestion", async () => {
    const { repo, revisions } = fakeRepo();
    expect(await saveAnswerCore(inProgress(), { subquestionId: 999, body: "답", pasted: false }, now, repo)).toEqual({ ok: false, reason: "unknown_subquestion" });
    expect(revisions).toEqual([]);
  });

  it("DB가 마감으로 막았으면 past_deadline, 단계로 막았으면 wrong_stage", async () => {
    const late = fakeRepo({ insertResult: "past_deadline" });
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "답", pasted: false }, now, late.repo)).toEqual({ ok: false, reason: "past_deadline" });
    const stage = fakeRepo({ insertResult: "wrong_stage" });
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "답", pasted: false }, now, stage.repo)).toEqual({ ok: false, reason: "wrong_stage" });
  });

  it(`${MAX_ANSWER_CHARS}자를 넘는 글은 invalid_input (분량 제한은 경고만 하지만 터무니없는 크기는 막는다)`, async () => {
    const { repo, revisions } = fakeRepo();
    const ok = "가".repeat(MAX_ANSWER_CHARS);
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: ok, pasted: false }, now, repo)).toEqual({ ok: true });
    expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: ok + "가", pasted: false }, now, repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(revisions).toHaveLength(1);
  });

  it.each([
    [{ subquestionId: "101", body: "답", pasted: false }],
    [{ subquestionId: 0, body: "답", pasted: false }],
    [{ subquestionId: 1.5, body: "답", pasted: false }],
    [{ subquestionId: 101, body: 3, pasted: false }],
    [{ subquestionId: 101, body: "답", pasted: "yes" }],
    [null],
  ])("모양이 틀린 요청 %j는 invalid_input", async (input) => {
    const { repo, revisions } = fakeRepo();
    expect(await saveAnswerCore(inProgress(), input as never, now, repo)).toEqual({ ok: false, reason: "invalid_input" });
    expect(revisions).toEqual([]);
  });
});

type Status = StudentSession["status"];
type StageCase = [string, readonly Status[], (status: Status, repo: ExamRepo) => Promise<unknown>];

describe("단계가 틀린 요청", () => {
  const now = new Date("2026-11-19T10:30:00Z");

  it.each<StageCase>([
    ["언어 고르기", ["in_progress", "followup", "completed"], (status, repo) => chooseLanguageCore(session({ status }), "ko", repo)],
    ["응시 시작", ["issued", "followup", "completed"], (status, repo) => startExamCore(session({ status, language: "ko" }), repo)],
    [
      "답안 저장",
      ["entered", "followup", "completed"],
      (status, repo) => saveAnswerCore(session({ status, language: "ko", startedAt: STARTED }), { subquestionId: 101, body: "답", pasted: false }, now, repo),
    ],
  ])("%s: %j에서는 wrong_stage이고 DB에 손대지 않는다", async (_name, statuses, run) => {
    for (const status of statuses) {
      const { repo, log, revisions } = fakeRepo();
      expect(await run(status, repo), status).toEqual({ ok: false, reason: "wrong_stage" });
      expect(log, status).toEqual([]);
      expect(revisions, status).toEqual([]);
    }
  });
});

const turn = (turnNo: number, outcome: "answered" | "refused" | "failed") => ({
  turnNo,
  question: `질문 ${turnNo}`,
  outcome,
  reply: outcome === "failed" ? null : "답",
  citedPages: [],
  reported: false,
});

describe("화면 내용 만들기", () => {
  const content: ExamContent = {
    durationMinutes: 60,
    foreignLanguages: ["en", "zh"],
    gate: NOT_SEQUENTIAL,
    rules: {
      A: { allowed: [], forbidden: ["전부 (AI 꺼짐)"], followup_kinds: ["reason"] },
      B: { allowed: ["개념의 정의와 설명"], forbidden: ["답안 작성·수정"], followup_kinds: ["reason"] },
      C: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
      D: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
    },
    questions: [
      {
        id: 1,
        position: 1,
        passage: "한국어 제시문",
        passageTr: { en: "English passage" },
        subquestions: [
          { id: 102, position: 2, prompt: "소문항 2", promptTr: {}, scopeGuideTr: {}, charLimit: 400, bundle: "A", aiQuestionLimit: 10 },
          { id: 101, position: 1, prompt: "소문항 1", promptTr: { en: "Subquestion 1" }, scopeGuideTr: { en: "AI may: ..." }, charLimit: 400, bundle: "B", aiQuestionLimit: 10 },
        ],
      },
    ],
    answers: [
      {
        subquestionId: 101,
        latestBody: "쓴 답",
        turns: [
          turn(1, "answered"),
          turn(2, "refused"),
          turn(3, "answered"),
          turn(4, "failed"),
          turn(5, "answered"),
        ],
        locked: false,
      },
      { subquestionId: 102, latestBody: null, turns: [], locked: false },
    ],
    materials: [
      { id: 8, title: "보충 자료", unit: "section" },
      { id: 7, title: "03-동기부여", unit: "page" },
    ],
    followupRounds: [],
  };
  const now = new Date("2026-11-19T10:59:00Z");

  describe("확인 질문 화면 (시험 전체 3회, 한 번에 한 회차)", () => {
    const FOLLOWUP_START = new Date("2026-11-19T11:01:00Z");
    const ROUND_AT = new Date("2026-11-19T11:05:00Z");
    const followup = (over: Partial<StudentSession> = {}) =>
      session({ status: "followup", language: "en", startedAt: STARTED, followupStartedAt: FOLLOWUP_START, ...over });
    type Round = ExamContent["followupRounds"][number];
    const r = (round: number, over: Partial<Round> = {}): Round => ({
      round,
      subquestionId: 101,
      question: `Question ${round}`,
      quote: null,
      latestBody: null,
      createdAt: ROUND_AT,
      submitted: true,
      ...over,
    });
    const withRounds = (rounds: Round[]) => ({ ...content, followupRounds: rounds });

    it("응시 중에는 확인 질문을 보내지 않는다", () => {
      expect(buildExamView(inProgress(), content, now).followup).toBeNull();
    });

    it("회차가 없으면 1회차를 만드는 중 (질문은 아직 없다)", () => {
      expect(buildExamView(followup({ followupStartedAt: null }), content, now).followup).toEqual({ stage: "preparing", nextRound: 1, total: 3 });
    });

    it("열린 회차 하나만 보낸다: 인용 문장(원문 그대로)·질문·쓰던 답, 지시문은 응시 언어, 남은 시간은 그 회차 질문 시각 + 5분", () => {
      const rounds = [r(1), r(2, { submitted: false, quote: "적용한 문장.", question: "Why did you write this?", latestBody: "쓰던 확인 답" })];
      const view = buildExamView(followup(), withRounds(rounds), new Date(ROUND_AT.getTime() + 60_000));
      expect(view.followup).toEqual({
        stage: "round",
        round: 2,
        total: 3,
        remainingSeconds: 240,
        questionPosition: 1,
        position: 1,
        manyQuestions: false,
        prompt: "Subquestion 1",
        quote: "적용한 문장.",
        question: "Why did you write this?",
        latestBody: "쓰던 확인 답",
      });
      expect(JSON.stringify(view.followup)).not.toContain("Question 1"); // 지난 회차 질문은 보내지 않는다
    });

    it("앞 회차를 냈으면 다음 회차를 만드는 중", () => {
      expect(buildExamView(followup(), withRounds([r(1), r(2)]), now).followup).toEqual({ stage: "preparing", nextRound: 3, total: 3 });
    });

    it("회차 마감이 지나면 남은 시간은 0 (자동으로 낸다)", () => {
      const view = buildExamView(followup(), withRounds([r(1, { submitted: false })]), new Date(ROUND_AT.getTime() + 6 * 60_000));
      expect(view.followup).toMatchObject({ stage: "round", round: 1, remainingSeconds: 0 });
    });
  });

  it("고를 수 있는 응시 언어는 한국어 + 시험이 내놓는 외국어", () => {
    expect(buildExamView(inProgress(), content, now).languages).toEqual(["ko", "en", "zh"]);
    expect(buildExamView(inProgress(), { ...content, foreignLanguages: ["en"] }, now).languages).toEqual(["ko", "en"]);
    expect(buildExamView(inProgress(), { ...content, foreignLanguages: [] }, now).languages).toEqual(["ko"]);
  });

  it("강의자료 이름과 단위를 자료 번호 순으로 넘긴다 (인용을 '이름 · n쪽(절)'으로 보이려고)", () => {
    expect(buildExamView(inProgress(), content, now).materials).toEqual([
      { materialId: 7, title: "03-동기부여", unit: "page" },
      { materialId: 8, title: "보충 자료", unit: "section" },
    ]);
  });

  it("한국어 응시: 원문, 소문항은 순서대로, 남은 시간은 서버 시각 기준", () => {
    const view = buildExamView(inProgress(), content, now);
    expect(view.remainingSeconds).toBe(60);
    const q = view.questions[0];
    expect(q.passage).toBe("한국어 제시문");
    expect(q.subquestions.map((s) => [s.subquestionId, s.prompt])).toEqual([
      [101, "소문항 1"],
      [102, "소문항 2"],
    ]);
  });

  it("외국어 응시: 번역이 있으면 번역, 없으면 원문", () => {
    const view = buildExamView(inProgress({ language: "en" }), content, now);
    const q = view.questions[0];
    expect(q.passage).toBe("English passage");
    expect(q.subquestions[0].prompt).toBe("Subquestion 1");
    expect(q.subquestions[1].prompt).toBe("소문항 2");
    expect(buildExamView(inProgress({ language: "zh" }), content, now).questions[0].passage).toBe("한국어 제시문");
  });

  it("AI 범위: 묶음 규칙표 문구, A 묶음은 꺼짐, 외국어는 범위 안내 번역", () => {
    const ko = buildExamView(inProgress(), content, now).questions[0].subquestions;
    expect(ko[0].aiScope).toEqual({ enabled: true, allowed: ["개념의 정의와 설명"], forbidden: ["답안 작성·수정"], translatedGuide: null });
    expect(ko[1].aiScope.enabled).toBe(false);
    const en = buildExamView(inProgress({ language: "en" }), content, now).questions[0].subquestions;
    expect(en[0].aiScope.translatedGuide).toBe("AI may: ...");
  });

  it("남은 AI 질문 = 횟수 - 답을 받은 질문만 (거절·장애는 세지 않는다), 쓴 답은 이어 보여 준다", () => {
    const subs = buildExamView(inProgress(), content, now).questions[0].subquestions;
    expect(subs[0]).toMatchObject({ aiQuestionLimit: 10, aiQuestionsLeft: 7, latestBody: "쓴 답", charLimit: 400 });
    expect(subs[0].turns.map((t) => t.turnNo)).toEqual([1, 2, 3, 4, 5]);
  });

  it("A 묶음은 횟수가 10으로 적혀 있어도 AI 꺼짐, 남은 질문 0", () => {
    const subs = buildExamView(inProgress(), content, now).questions[0].subquestions;
    expect(subs[1]).toMatchObject({ aiQuestionLimit: 0, aiQuestionsLeft: 0, latestBody: "" });
    expect(subs[1].aiScope.enabled).toBe(false);
  });

  it("답을 받은 질문이 횟수를 넘었어도(횟수를 줄인 경우) 남은 질문은 0 아래로 내려가지 않는다", () => {
    const over: ExamContent = {
      ...content,
      answers: [{ subquestionId: 101, latestBody: null, turns: Array.from({ length: 12 }, (_, i) => turn(i + 1, "answered")), locked: false }],
    };
    expect(buildExamView(inProgress(), over, now).questions[0].subquestions[0].aiQuestionsLeft).toBe(0);
  });

  it("문항이 여럿이면 문항 순서대로, 순서 값이 같으면 id 순", () => {
    const sub = (id: number, position: number) => ({
      id, position, prompt: `p${id}`, promptTr: {}, scopeGuideTr: {}, charLimit: 400, bundle: "B" as const, aiQuestionLimit: 10,
    });
    const multi: ExamContent = {
      ...content,
      questions: [
        { id: 7, position: 2, passage: "둘째", passageTr: {}, subquestions: [sub(203, 1), sub(201, 1)] },
        { id: 5, position: 1, passage: "첫째 b", passageTr: {}, subquestions: [sub(102, 1)] },
        { id: 3, position: 1, passage: "첫째 a", passageTr: {}, subquestions: [sub(101, 1)] },
      ],
      answers: [],
    };
    const view = buildExamView(inProgress(), multi, now);
    expect(view.questions.map((q) => q.passage)).toEqual(["첫째 a", "첫째 b", "둘째"]);
    expect(view.questions[2].subquestions.map((s) => s.subquestionId)).toEqual([201, 203]);
  });

  it("응시 중이 아니면 남은 시간이 없다", () => {
    expect(buildExamView(session({ language: "ko" }), content, now).remainingSeconds).toBeNull();
  });

  it("화면 내용에는 응시 번호·가명이 없다", () => {
    const text = JSON.stringify(buildExamView(inProgress(), content, now));
    expect(text).not.toContain("DEV-01");
    expect(text).not.toContain("attemptId");
  });
});

describe("소문항 순서대로 풀기", () => {
  const now = new Date("2026-11-19T10:30:00Z");
  const gate = (current: number | null): SequenceGate => ({ sequential: true, currentSubquestionId: current });

  describe("답안 저장", () => {
    it("지금 열린 소문항은 평소처럼 쌓는다", async () => {
      const { repo, revisions } = fakeRepo({ gate: gate(101) });
      expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "새 답", pasted: false }, now, repo)).toEqual({ ok: true });
      expect(revisions).toHaveLength(1);
    });

    it.each([
      ["낸 앞 소문항 (지금은 102가 열림)", 101, 102],
      ["아직 안 열린 뒤 소문항", 102, 101],
      ["다 낸 뒤", 101, null],
    ])("%s은 subquestion_closed, DB에 보내지 않는다", async (_name, sub, current) => {
      const { repo, revisions } = fakeRepo({ gate: gate(current) });
      expect(await saveAnswerCore(inProgress(), { subquestionId: sub, body: "몰래 고친 답", pasted: false }, now, repo)).toEqual({
        ok: false,
        reason: "subquestion_closed",
      });
      expect(revisions).toEqual([]);
    });

    it("서버가 본 뒤 그 사이 잠겼으면 DB 트리거가 막고 subquestion_closed", async () => {
      const { repo } = fakeRepo({ gate: gate(101), insertResult: "subquestion_closed" });
      expect(await saveAnswerCore(inProgress(), { subquestionId: 101, body: "늦은 저장", pasted: false }, now, repo)).toEqual({
        ok: false,
        reason: "subquestion_closed",
      });
    });

    it("꺼진 시험은 어느 소문항이든 쓴다 (지금과 같다)", async () => {
      const { repo, revisions } = fakeRepo();
      await saveAnswerCore(inProgress(), { subquestionId: 101, body: "가", pasted: false }, now, repo);
      await saveAnswerCore(inProgress(), { subquestionId: 102, body: "나", pasted: false }, now, repo);
      expect(revisions).toHaveLength(2);
    });
  });

  describe("[이 소문항 내기]", () => {
    function submitRepo() {
      const calls: string[] = [];
      const repo: SubmitRepo = {
        async changeStatus(attemptId, from, to, actor) {
          calls.push(`changeStatus:${attemptId}:${from}->${to}:${actor}`);
          return true;
        },
        async hasAnswerSentences() {
          return false;
        },
        async latestBodies() {
          calls.push("latestBodies");
          return [{ answerId: 1101, roundId: null, body: "첫 문장. 둘째 문장." }];
        },
        async insertSentences(rows) {
          calls.push(`insertSentences:${rows.length}`);
          return "ok";
        },
        async followupRounds() {
          return [];
        },
        async submitRound() {
          return "ok";
        },
      };
      return { repo, calls };
    }

    it("잠그고 다음 소문항이 열리면 제출하지 않는다", async () => {
      const { repo, log } = fakeRepo({ lockResult: "locked" });
      const sub = submitRepo();
      expect(await submitSubquestionCore(inProgress({ attemptId: 42 }), { subquestionId: 101 }, now, repo, sub.repo)).toEqual({ ok: true });
      expect(log).toEqual(["lockSubquestion:42:101"]); // 응시 번호는 세션(쿠키)에서
      expect(sub.calls).toEqual([]);
    });

    it("마지막 소문항을 내면 [제출]과 같다: 확인 질문 중으로 넘기고 문장을 나눈다", async () => {
      const { repo } = fakeRepo({ lockResult: "last" });
      const sub = submitRepo();
      expect(await submitSubquestionCore(inProgress(), { subquestionId: 102 }, now, repo, sub.repo)).toEqual({ ok: true });
      expect(sub.calls).toEqual(["changeStatus:1:in_progress->followup:student", "latestBodies", "insertSentences:2"]);
    });

    it("두 번 눌러 이미 잠긴 칸이면 아무것도 넘기지 않는다", async () => {
      const { repo } = fakeRepo({ lockResult: "already" });
      const sub = submitRepo();
      expect(await submitSubquestionCore(inProgress(), { subquestionId: 101 }, now, repo, sub.repo)).toEqual({ ok: true });
      expect(sub.calls).toEqual([]);
    });

    it("마지막을 낸 요청이 먼저 제출을 끝냈으면(확인 질문 중) 두 번째 누름은 DB에 가지 않는다", async () => {
      const { repo, log } = fakeRepo();
      const sub = submitRepo();
      expect(await submitSubquestionCore(inProgress({ status: "followup" }), { subquestionId: 102 }, now, repo, sub.repo)).toEqual({ ok: true });
      expect(log).toEqual([]);
      expect(sub.calls).toEqual([]);
    });

    it("지금 열린 소문항이 아니면 DB가 거부한 이유를 그대로 돌려준다", async () => {
      const { repo } = fakeRepo({ lockResult: "subquestion_closed" });
      expect(await submitSubquestionCore(inProgress(), { subquestionId: 102 }, now, repo, submitRepo().repo)).toEqual({
        ok: false,
        reason: "subquestion_closed",
      });
    });

    it("마감 + 여유가 지났으면 잠그지 않는다 (시간 끝 제출이 맡는다)", async () => {
      const { repo, log } = fakeRepo();
      const late = new Date(DEADLINE.getTime() + (DEADLINE_GRACE_SECONDS + 1) * 1000);
      expect(await submitSubquestionCore(inProgress(), { subquestionId: 101 }, late, repo, submitRepo().repo)).toEqual({
        ok: false,
        reason: "past_deadline",
      });
      expect(log).toEqual([]);
    });

    it.each([[{}], [{ subquestionId: "101" }], [{ subquestionId: -1 }], [null]])("모양이 틀린 요청 %j는 invalid_input", async (input) => {
      const { repo, log } = fakeRepo();
      expect(await submitSubquestionCore(inProgress(), input as never, now, repo, submitRepo().repo)).toEqual({ ok: false, reason: "invalid_input" });
      expect(log).toEqual([]);
    });

    it("응시 시작 전이면 wrong_stage", async () => {
      const { repo } = fakeRepo();
      expect(await submitSubquestionCore(session({ language: "ko" }), { subquestionId: 101 }, now, repo, submitRepo().repo)).toEqual({
        ok: false,
        reason: "wrong_stage",
      });
    });
  });

  describe("화면 내용", () => {
    const sub = (id: number, position: number, prompt: string) => ({
      id, position, prompt, promptTr: {}, scopeGuideTr: {}, charLimit: 300, bundle: "B" as const, aiQuestionLimit: 3,
    });
    const content = (current: number | null, locked: number[]): ExamContent => ({
      durationMinutes: 45,
      foreignLanguages: [],
      gate: gate(current),
      rules: {
        A: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
        B: { allowed: ["개념"], forbidden: ["적용"], followup_kinds: ["reason"] },
        C: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
        D: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
      },
      questions: [
        { id: 2, position: 2, passage: "둘째 제시문", passageTr: {}, subquestions: [sub(22, 2, "2(나) | 표 |"), sub(21, 1, "2(가)")] },
        { id: 1, position: 1, passage: "첫 제시문", passageTr: {}, subquestions: [sub(12, 2, "1(나)"), sub(11, 1, "1(가)")] },
      ],
      answers: [11, 12, 21, 22].map((id) => ({ subquestionId: id, latestBody: `답 ${id}`, turns: [], locked: locked.includes(id) })),
      materials: [],
      followupRounds: [],
    });

    it("처음에는 1(가)만 열리고, 뒤 소문항은 지시문·글이 비어 오며, 안 열린 문항은 제시문도 비어 온다", () => {
      const view = buildExamView(inProgress(), content(11, []), now);
      expect(view.sequence).toEqual({ current: 1, total: 4 });
      const [q1, q2] = view.questions;
      expect(q1.passage).toBe("첫 제시문");
      expect(q1.subquestions.map((s) => [s.subquestionId, s.state, s.prompt])).toEqual([
        [11, "open", "1(가)"],
        [12, "upcoming", ""],
      ]);
      expect(q1.subquestions[1]).toMatchObject({ latestBody: "", turns: [], charLimit: 0 });
      // AI 범위(묶음 규칙)와 질문 횟수는 문제 내용이 아니라 보낸다: 시작 전 안내가 소문항마다 보여 준다
      expect(q1.subquestions[1]).toMatchObject({ aiQuestionsLeft: 3, aiScope: { enabled: true, allowed: ["개념"], forbidden: ["적용"] } });
      expect(q2.passage).toBe("");
      expect(q2.subquestions.every((s) => s.state === "upcoming" && s.prompt === "")).toBe(true);
      expect(JSON.stringify(view)).not.toContain("표"); // 2(나)의 표는 어디에도 실리지 않는다
    });

    it("1(가)를 내면 1(가)는 읽기만(submitted), 1(나)가 열린다", () => {
      const view = buildExamView(inProgress(), content(12, [11]), now);
      expect(view.sequence).toEqual({ current: 2, total: 4 });
      expect(view.questions[0].subquestions.map((s) => [s.state, s.latestBody])).toEqual([
        ["submitted", "답 11"],
        ["open", "답 12"],
      ]);
    });

    it("2(나)가 열려야 2(나)의 지시문(표)이 처음 실린다", () => {
      const view = buildExamView(inProgress(), content(22, [11, 12, 21]), now);
      expect(view.sequence).toEqual({ current: 4, total: 4 });
      expect(view.questions[1].passage).toBe("둘째 제시문");
      expect(view.questions[1].subquestions[1]).toMatchObject({ state: "open", prompt: "2(나) | 표 |" });
    });

    it("다 냈으면 current는 null, 모두 submitted", () => {
      const view = buildExamView(inProgress(), content(null, [11, 12, 21, 22]), now);
      expect(view.sequence).toEqual({ current: null, total: 4 });
      expect(view.questions.flatMap((q) => q.subquestions).every((s) => s.state === "submitted")).toBe(true);
    });

    it("꺼진 시험은 sequence가 null이고 모든 소문항이 open (지금과 같다)", () => {
      const view = buildExamView(inProgress(), { ...content(null, []), gate: NOT_SEQUENTIAL }, now);
      expect(view.sequence).toBeNull();
      expect(view.questions.flatMap((q) => q.subquestions).every((s) => s.state === "open" && s.prompt !== "")).toBe(true);
    });
  });
});
