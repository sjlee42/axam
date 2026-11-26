import { describe, expect, it } from "vitest";

import type { ExamStatus } from "../db-enums";
import type { Rulebook, SetupDoc } from "./setup-core";
import { actionEmphasis, actionsFor, blockersFor, changeExamStatusCore, EXAM_ACTIONS, finishAttemptOnClose, isBackStep, type ExamAction, type FinishRepo, type Readiness, type StatusRepo } from "./status-core";

const rules: Rulebook = {
  A: { allowed: [], forbidden: ["전부"], followup_kinds: ["reason"] },
  B: { allowed: ["개념"], forbidden: ["적용"], followup_kinds: ["reason", "condition_change"] },
  C: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
  D: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
};

const fullDoc = (bundle: "A" | "B" = "B"): SetupDoc => ({
  title: "t",
  durationMinutes: 60,
  questions: [
    {
      id: 1,
      passage: "p",
      subquestions: [
        {
          id: 2,
          prompt: "q",
          charLimit: 400,
          bundle,
          aiQuestionLimit: 10,
          rubric: [{ id: 3, name: "n", description: "d", points: 5, aiSuggested: false }],
          commonFollowups: [{ id: 4, kind: "reason", body: "왜?" }],
        },
      ],
    },
  ],
});

const ready = (over: Partial<Readiness> = {}): Readiness => ({
  doc: fullDoc(),
  rules,
  materials: [{ fileName: "a.pdf", pages: 62, converted: 62 }],
  missingTranslations: { en: 0, zh: 0 },
  foreignLanguages: ["en", "zh"],
  attempts: [],
  ...over,
});

describe("actionsFor", () => {
  it("상태마다 누를 수 있는 버튼", () => {
    expect(actionsFor("draft")).toEqual(["select_done"]);
    expect(actionsFor("checking")).toEqual(["reopen", "finalize"]);
    expect(actionsFor("ready")).toEqual(["back_to_checking", "open"]);
    expect(actionsFor("open")).toEqual(["back_to_ready", "close"]);
    expect(actionsFor("grading")).toEqual(["back_to_open", "finish_grading"]);
    expect(actionsFor("grading", 2)).toEqual(["back_to_open", "close", "finish_grading"]);
    expect(actionsFor("graded")).toEqual(["back_to_grading"]);
  });
});

describe("blockersFor", () => {
  it("[선택 완료]: 다 썼고 근거 자료가 있으면 없음", () => {
    expect(blockersFor("select_done", ready())).toEqual([]);
  });

  it("[선택 완료]: 설정의 빈 곳", () => {
    const doc = fullDoc();
    doc.questions[0].subquestions[0].bundle = null;
    expect(blockersFor("select_done", ready({ doc }))).toEqual([{ kind: "setup", missing: { kind: "no_bundle", q: 1, s: 1 } }]);
  });

  it("강의자료가 없어도 넘어갈 수 있다 (시험 AI는 제시문만으로 답한다, 11.21)", () => {
    expect(blockersFor("select_done", ready({ materials: [] }))).toEqual([]);
    expect(blockersFor("finalize", ready({ materials: [] }))).toEqual([]);
  });

  it("모든 소문항이 A(AI 꺼짐)면 근거 자료 없이도 된다", () => {
    expect(blockersFor("select_done", ready({ doc: fullDoc("A"), materials: [] }))).toEqual([]);
  });

  it("쪽이 없는 근거 자료", () => {
    expect(blockersFor("finalize", ready({ materials: [{ fileName: "x.pdf", pages: 0, converted: 0 }] }))).toEqual([{ kind: "material_without_pages", fileName: "x.pdf" }]);
  });

  it("글자로 다 옮기지 않은 자료가 있으면 [선택 완료]·[최종 완료] 둘 다 막는다 (한 줄만)", () => {
    const materials = [
      { fileName: "a.pdf", pages: 10, converted: 9 },
      { fileName: "b.pdf", pages: 4, converted: 0 },
      { fileName: "c.md", pages: 3, converted: 3 },
    ];
    for (const action of ["select_done", "finalize"] as const) {
      expect(blockersFor(action, ready({ materials }))).toEqual([{ kind: "materials_not_converted" }]);
    }
    expect(blockersFor("select_done", ready({ materials: [materials[2]] }))).toEqual([]);
  });

  it("[응시 열기]: 언어별로 빠진 번역", () => {
    expect(blockersFor("open", ready({ missingTranslations: { en: 0, zh: 3 } }))).toEqual([{ kind: "translations_missing", language: "zh", count: 3 }]);
  });

  it("[응시 열기]: 시험이 내놓는 외국어의 번역만 요구한다 (꺼 둔 언어는 빠져 있어도 된다)", () => {
    expect(blockersFor("open", ready({ foreignLanguages: ["en"], missingTranslations: { en: 0, zh: 3 } }))).toEqual([]);
    expect(blockersFor("open", ready({ foreignLanguages: ["en"], missingTranslations: { en: 2, zh: 3 } }))).toEqual([{ kind: "translations_missing", language: "en", count: 2 }]);
  });

  it("[응시 열기]: 외국어를 다 끄면(한국어만 응시) 번역 없이 연다", () => {
    expect(blockersFor("open", ready({ foreignLanguages: [], missingTranslations: { en: 7, zh: 7 } }))).toEqual([]);
  });

  it("[채점 완료]: 끝나지 않은 응시와 점수가 덜 찬 응시. 입장 전·입장은 세지 않는다", () => {
    const attempts: Readiness["attempts"] = [
      { status: "completed", answers: 2, scoredAnswers: 2, gradingOpened: false },
      { status: "completed", answers: 2, scoredAnswers: 1, gradingOpened: false },
      { status: "followup", answers: 2, scoredAnswers: 0, gradingOpened: false },
      { status: "issued", answers: 0, scoredAnswers: 0, gradingOpened: false },
      { status: "entered", answers: 0, scoredAnswers: 0, gradingOpened: false },
    ];
    expect(blockersFor("finish_grading", ready({ attempts }))).toEqual([
      { kind: "unfinished_attempts", count: 1 },
      { kind: "unscored_attempts", count: 1 },
    ]);
  });

  it("앞 단계로 가는 버튼만 되돌리기로 가린다", () => {
    expect(["reopen", "back_to_checking", "back_to_ready", "back_to_open", "back_to_grading"].every((a) => isBackStep(a as ExamAction))).toBe(true);
    expect(["select_done", "finalize", "open", "close", "finish_grading"].some((a) => isBackStep(a as ExamAction))).toBe(false);
  });

  it("되돌리기는 바로 앞 단계로 한 칸만 간다", () => {
    expect(EXAM_ACTIONS.back_to_checking).toEqual({ from: "ready", to: "checking" });
    expect(EXAM_ACTIONS.back_to_ready).toEqual({ from: "open", to: "ready" });
    expect(EXAM_ACTIONS.back_to_open).toEqual({ from: "grading", to: "open" });
    expect(EXAM_ACTIONS.back_to_grading).toEqual({ from: "graded", to: "grading" });
  });

  it("준비 완료·점검 중으로 되돌리기: 들어온 학생이 한 명이라도 있으면 막는다 (문항 잠금이 풀리면 응시 조건이 남지 않는다)", () => {
    expect(blockersFor("back_to_ready", ready())).toEqual([]);
    expect(blockersFor("back_to_checking", ready())).toEqual([]);
    // 학번·이름으로 막 들어온 학생(issued, 답안 칸 없음)도 센다
    const justEntered: Readiness["attempts"] = [{ status: "issued", answers: 0, scoredAnswers: 0, gradingOpened: false }];
    expect(blockersFor("back_to_ready", ready({ attempts: justEntered }))).toEqual([{ kind: "attempt_records" }]);
    expect(blockersFor("back_to_checking", ready({ attempts: justEntered }))).toEqual([{ kind: "attempt_records" }]);
  });

  it("응시 중으로 되돌리기: 채점을 시작했으면(점수·답안지 열기) 막는다. 아니면 완료된 응시가 있어도 된다", () => {
    const untouched: Readiness["attempts"] = [{ status: "completed", answers: 2, scoredAnswers: 0, gradingOpened: false }];
    expect(blockersFor("back_to_open", ready({ attempts: untouched }))).toEqual([]);
    const scored: Readiness["attempts"] = [{ status: "completed", answers: 2, scoredAnswers: 1, gradingOpened: false }];
    expect(blockersFor("back_to_open", ready({ attempts: scored }))).toEqual([{ kind: "grading_started" }]);
    // 답안지를 열면 채점 기록이 생긴다: 되돌리면 채점 시간이 섞인다
    const opened: Readiness["attempts"] = [{ status: "completed", answers: 2, scoredAnswers: 0, gradingOpened: true }];
    expect(blockersFor("back_to_open", ready({ attempts: opened }))).toEqual([{ kind: "grading_started" }]);
  });

  it("채점 중으로 되돌리기는 갖출 것이 없다", () => {
    expect(blockersFor("back_to_grading", ready({ attempts: [{ status: "completed", answers: 2, scoredAnswers: 2, gradingOpened: false }] }))).toEqual([]);
  });
});

function fakeRepo(init: { status?: ExamStatus | null; readiness?: Readiness; change?: Awaited<ReturnType<StatusRepo["changeStatus"]>>; unfinished?: number[]; failOn?: number } = {}) {
  const calls: string[] = [];
  const repo: StatusRepo = {
    async findExam() {
      return init.status === null ? null : { status: init.status ?? "draft" };
    },
    async readiness() {
      return init.readiness ?? ready();
    },
    async changeStatus(examId, from, to) {
      calls.push(`change ${from}->${to}`);
      return init.change ?? true;
    },
    async unfinishedAttempts() {
      return init.unfinished ?? [];
    },
    async finishAttempt(id) {
      calls.push(`finish ${id}`);
      if (id === init.failOn) throw new Error("boom");
    },
    async endSetupSession(examId, sessionId) {
      calls.push(`endSetup ${sessionId}`);
    },
  };
  return { repo, calls };
}

describe("changeExamStatusCore", () => {
  it("미리 본 뒤 그사이 글자 없는 자료가 생겨 DB가 막으면 not_ready (materials_not_converted)", async () => {
    const { repo } = fakeRepo({ change: "materials_not_converted" });
    expect(await changeExamStatusCore({ examId: 1, action: "select_done" }, repo)).toEqual({ ok: false, reason: "not_ready", blockers: [{ kind: "materials_not_converted" }] });
  });

  it("[선택 완료]: 상태를 바꾸고 S1 작업 시간을 닫는다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await changeExamStatusCore({ examId: 1, action: "select_done", setupSessionId: 9 }, repo)).toEqual({ ok: true });
    expect(calls).toEqual(["change draft->checking", "endSetup 9"]);
  });

  it("갖출 것이 없으면 바꾸지 않고 목록을 돌려준다", async () => {
    const { repo, calls } = fakeRepo({ readiness: ready({ materials: [{ fileName: "x.pdf", pages: 0, converted: 0 }] }) });
    expect(await changeExamStatusCore({ examId: 1, action: "select_done" }, repo)).toEqual({ ok: false, reason: "not_ready", blockers: [{ kind: "material_without_pages", fileName: "x.pdf" }] });
    expect(calls).toEqual([]);
  });

  it("지금 상태가 버튼의 출발 상태가 아니면 conflict, 상태 함수가 false여도 conflict", async () => {
    expect(await changeExamStatusCore({ examId: 1, action: "finalize" }, fakeRepo({ status: "draft" }).repo)).toEqual({ ok: false, reason: "conflict" });
    expect(await changeExamStatusCore({ examId: 1, action: "select_done" }, fakeRepo({ change: false }).repo)).toEqual({ ok: false, reason: "conflict" });
  });

  it("잘못된 입력, 안 보이는 시험", async () => {
    expect(await changeExamStatusCore({ examId: "1", action: "open" }, fakeRepo().repo)).toEqual({ ok: false, reason: "invalid" });
    expect(await changeExamStatusCore({ examId: 1, action: "delete" }, fakeRepo().repo)).toEqual({ ok: false, reason: "invalid" });
    expect(await changeExamStatusCore({ examId: 1, action: "toString" }, fakeRepo().repo)).toEqual({ ok: false, reason: "invalid" });
    expect(await changeExamStatusCore({ examId: 1, action: "open" }, fakeRepo({ status: null }).repo)).toEqual({ ok: false, reason: "not_found" });
  });

  it("[응시 닫기]: 채점 중으로 바꾼 뒤 끝나지 않은 응시를 하나씩 끝낸다. 하나가 실패해도 나머지는 한다", async () => {
    const { repo, calls } = fakeRepo({ status: "open", unfinished: [5, 6, 7], failOn: 6 });
    expect(await changeExamStatusCore({ examId: 1, action: "close" }, repo)).toEqual({ ok: true, finished: { done: 2, failed: 1 } });
    expect(calls).toEqual(["change open->grading", "finish 5", "finish 6", "finish 7"]);
  });

  it("되돌리기: 앞 단계로 바꾸고 다른 일은 하지 않는다", async () => {
    const { repo, calls } = fakeRepo({ status: "grading" });
    expect(await changeExamStatusCore({ examId: 1, action: "back_to_open" }, repo)).toEqual({ ok: true });
    expect(calls).toEqual(["change grading->open"]);
  });

  it("되돌리기: 미리 본 뒤 그사이 학생이 입장하거나 점수가 들어가 DB가 막으면 not_ready", async () => {
    const entered = fakeRepo({ status: "open", change: "attempt_records" }).repo;
    expect(await changeExamStatusCore({ examId: 1, action: "back_to_ready" }, entered)).toEqual({ ok: false, reason: "not_ready", blockers: [{ kind: "attempt_records" }] });
    const scored = fakeRepo({ status: "grading", change: "grading_started" }).repo;
    expect(await changeExamStatusCore({ examId: 1, action: "back_to_open" }, scored)).toEqual({ ok: false, reason: "not_ready", blockers: [{ kind: "grading_started" }] });
  });

  it("채점 중에 [응시 닫기]를 다시 누르면 남은 응시만 마저 끝낸다", async () => {
    const { repo, calls } = fakeRepo({ status: "grading", unfinished: [6] });
    expect(await changeExamStatusCore({ examId: 1, action: "close" }, repo)).toEqual({ ok: true, finished: { done: 1, failed: 0 } });
    expect(calls).toEqual(["finish 6"]);
  });
});

function finishRepo(
  start: Parameters<FinishRepo["changeStatus"]>[1],
  opts: { raceTo?: Parameters<FinishRepo["changeStatus"]>[1]; language?: Awaited<ReturnType<FinishRepo["attempt"]>>["language"] } = {},
) {
  let status = start;
  let raced = false;
  const calls: string[] = [];
  const repo: FinishRepo = {
    async attempt() {
      return { status, language: opts.language ?? "ko" };
    },
    async markTranslationMissed() {
      calls.push("missed");
    },
    async changeStatus(id, from, to) {
      calls.push(`${from}->${to}`);
      if (opts.raceTo && !raced) {
        // 학생의 마지막 요청이 먼저 상태를 바꿨다
        raced = true;
        status = opts.raceTo;
        return false;
      }
      if (status !== from) return false;
      status = to;
      return true;
    },
    async split(id, isFollowup) {
      calls.push(`split ${isFollowup ? "followup" : "answer"}`);
    },
  };
  return { repo, calls, get status() {
    return status;
  } };
}

describe("finishAttemptOnClose", () => {
  it("응시 중 → 확인 질문 중 → 완료, 답안과 확인 답 문장 나누기", async () => {
    const f = finishRepo("in_progress");
    await finishAttemptOnClose(1, f.repo);
    expect(f.status).toBe("completed");
    expect(f.calls).toEqual(["in_progress->followup", "split answer", "followup->completed", "split answer", "split followup"]);
  });

  it("번역 확인 중이면 완료로", async () => {
    const f = finishRepo("translation_check");
    await finishAttemptOnClose(1, f.repo);
    expect(f.status).toBe("completed");
  });

  it("입장 전·입장은 그대로", async () => {
    for (const s of ["issued", "entered"] as const) {
      const f = finishRepo(s);
      await finishAttemptOnClose(1, f.repo);
      expect(f.status).toBe(s);
      expect(f.calls).toEqual([]);
    }
  });

  it("외국어 응시를 확인 질문 중·번역 확인 중에서 닫으면 번역 확인을 마치지 않았다고 적는다 (상태 바꾸기 전에)", async () => {
    const followup = finishRepo("followup", { language: "en" });
    await finishAttemptOnClose(1, followup.repo);
    expect(followup.status).toBe("completed");
    expect(followup.calls).toEqual(["missed", "split answer", "followup->completed", "split answer", "split followup"]);

    const check = finishRepo("translation_check", { language: "zh" });
    await finishAttemptOnClose(1, check.repo);
    expect(check.status).toBe("completed");
    expect(check.calls).toEqual(["missed", "translation_check->completed", "split answer", "split followup"]);
  });

  it("한국어 응시는 닫아도 적지 않는다", async () => {
    for (const s of ["in_progress", "followup", "translation_check"] as const) {
      const f = finishRepo(s, { language: "ko" });
      await finishAttemptOnClose(1, f.repo);
      expect(f.status).toBe("completed");
      expect(f.calls).not.toContain("missed");
    }
  });

  it("학생이 같은 때 제출해 상태가 먼저 바뀌어도 다시 읽고 끝낸다", async () => {
    const f = finishRepo("in_progress", { raceTo: "followup" });
    await finishAttemptOnClose(1, f.repo);
    expect(f.status).toBe("completed");
  });
});

describe("actionEmphasis", () => {
  it("되돌리기는 회색, 나머지는 주 버튼", () => {
    expect(actionEmphasis("back_to_open")).toBe("secondary");
    expect(actionEmphasis("reopen")).toBe("secondary");
    expect(actionEmphasis("close")).toBe("primary");
    expect(actionEmphasis("open", 3)).toBe("primary");
  });

  it("[채점 완료]는 미채점 수를 넘긴 화면에서 남았을 때만 회색. 넘기지 않으면 지금처럼 주 버튼", () => {
    expect(actionEmphasis("finish_grading", 2)).toBe("secondary");
    expect(actionEmphasis("finish_grading", 0)).toBe("primary");
    expect(actionEmphasis("finish_grading")).toBe("primary");
  });
});
