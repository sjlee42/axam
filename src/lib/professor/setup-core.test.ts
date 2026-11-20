import { describe, expect, it } from "vitest";

import {
  buildSetupDoc,
  classifySetupError,
  examCodeEditable,
  missingForSelection,
  parseExamBasics,
  parseNewExam,
  parseSetupDoc,
  sameExceptBundles,
  saveSetupCore,
  toSetupPayload,
  type Rulebook,
  type SetupDoc,
  type SetupRepo,
  type SubquestionDraft,
} from "./setup-core";

const rules: Rulebook = {
  A: { allowed: [], forbidden: ["전부"], followup_kinds: ["reason"] },
  B: { allowed: ["개념"], forbidden: ["적용"], followup_kinds: ["reason", "condition_change"] },
  C: { allowed: ["개념"], forbidden: ["오류 위치"], followup_kinds: ["reason"] },
  D: { allowed: ["아이디어"], forbidden: ["결정"], followup_kinds: ["reason"] },
};

const sub = (over: Partial<SubquestionDraft> = {}): SubquestionDraft => ({
  id: null,
  prompt: "기대이론으로 분석하시오",
  charLimit: 400,
  bundle: "B",
  aiQuestionLimit: 10,
  rubric: [{ id: null, name: "개념 적용", description: "세 요소를 사례에 연결", points: 5, aiSuggested: false }],
  commonFollowups: [{ id: null, kind: "reason", body: "왜 그렇게 판단했나요?" }],
  ...over,
});

const doc = (over: Partial<SetupDoc> = {}): SetupDoc => ({
  title: "조직행동 중간",
  durationMinutes: 60,
  questions: [{ id: null, passage: "사례: 김 대리는…", subquestions: [sub()] }],
  ...over,
});

describe("parseExamBasics", () => {
  it("제목은 앞뒤 공백을 지우고, 비거나 너무 길면 안 된다", () => {
    expect(parseExamBasics({ title: "  중간  ", durationMinutes: 60 })).toEqual({ title: "중간", durationMinutes: 60 });
    expect(parseExamBasics({ title: "   ", durationMinutes: 60 })).toBeNull();
    expect(parseExamBasics({ title: "가".repeat(201), durationMinutes: 60 })).toBeNull();
    expect(parseExamBasics({ title: 3, durationMinutes: 60 })).toBeNull();
  });
  it("시험 시간은 1~600분 정수", () => {
    expect(parseExamBasics({ title: "x", durationMinutes: 0 })).toBeNull();
    expect(parseExamBasics({ title: "x", durationMinutes: 601 })).toBeNull();
    expect(parseExamBasics({ title: "x", durationMinutes: 30.5 })).toBeNull();
    expect(parseExamBasics({ title: "x", durationMinutes: "60" })).toBeNull();
  });
});

describe("parseNewExam (새 시험의 시험ID)", () => {
  it("제목·시간·시험ID가 맞으면 받는다. 시험ID는 앞뒤 공백만 지우고 대소문자는 그대로", () => {
    expect(parseNewExam({ title: "중간", durationMinutes: 60, examCode: " Mgmt-2026 " })).toEqual({ ok: true, title: "중간", durationMinutes: 60, examCode: "Mgmt-2026" });
  });
  it.each([[""], ["abc"], ["x".repeat(21)], ["MGMT_2026"], ["MGMT 2026"], ["시험ID"], [undefined]])("시험ID %j는 bad_exam_code", (examCode) => {
    expect(parseNewExam({ title: "중간", durationMinutes: 60, examCode })).toEqual({ ok: false, reason: "bad_exam_code" });
  });
  it("제목·시간이 틀리면 invalid", () => {
    expect(parseNewExam({ title: " ", durationMinutes: 60, examCode: "MGMT" })).toEqual({ ok: false, reason: "invalid" });
  });
  it("시험ID는 작성 중·점검 중에만 바꾼다", () => {
    expect(examCodeEditable("draft")).toBe(true);
    expect(examCodeEditable("checking")).toBe(true);
    for (const s of ["ready", "open", "grading", "graded"] as const) expect(examCodeEditable(s)).toBe(false);
  });
});

describe("parseSetupDoc", () => {
  it("맞는 설정은 글의 앞뒤 공백을 지워 돌려준다", () => {
    const d = doc({ questions: [{ id: null, passage: "  제시문\n둘째 줄  ", subquestions: [sub({ prompt: " 질문 " })] }] });
    const parsed = parseSetupDoc(d);
    expect(parsed?.questions[0].passage).toBe("제시문\n둘째 줄");
    expect(parsed?.questions[0].subquestions[0].prompt).toBe("질문");
  });

  it("작성 중에는 덜 쓴 것도 받는다 (빈 질문, 묶음 없음, 기준 없음)", () => {
    const parsed = parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ prompt: "", bundle: null, rubric: [], commonFollowups: [] })] }] }));
    expect(parsed).not.toBeNull();
  });

  it("배점은 0 이상, 소수 한 자리까지", () => {
    const withPoints = (points: number) => parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ rubric: [{ id: null, name: "a", description: "b", points, aiSuggested: false }] })] }] }));
    expect(withPoints(2.5)?.questions[0].subquestions[0].rubric[0].points).toBe(2.5);
    expect(withPoints(-1)).toBeNull();
    expect(withPoints(2.25)).toBeNull();
    expect(withPoints(Number.NaN)).toBeNull();
  });

  it("AI 제안 표시(aiSuggested)는 참·거짓만 받고 그대로 둔다", () => {
    const withFlag = (aiSuggested: unknown) =>
      parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ rubric: [{ id: null, name: "a", description: "b", points: 1, aiSuggested: aiSuggested as boolean }] })] }] }));
    expect(withFlag(true)?.questions[0].subquestions[0].rubric[0].aiSuggested).toBe(true);
    expect(withFlag(undefined)).toBeNull();
    expect(withFlag("true")).toBeNull();
  });

  it("없는 묶음·없는 질문 유형·범위 밖 분량은 막는다", () => {
    expect(parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ bundle: "E" as never })] }] }))).toBeNull();
    expect(parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ commonFollowups: [{ id: null, kind: "other" as never, body: "x" }] })] }] }))).toBeNull();
    expect(parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ charLimit: 0 })] }] }))).toBeNull();
    expect(parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ aiQuestionLimit: -1 })] }] }))).toBeNull();
  });

  it("같은 번호가 두 번 오거나, 새 문항 아래에 번호 있는 소문항이 오면 막는다 (다른 문항에서 옮겨 온 것)", () => {
    expect(parseSetupDoc(doc({ questions: [{ id: 1, passage: "", subquestions: [] }, { id: 1, passage: "", subquestions: [] }] }))).toBeNull();
    expect(parseSetupDoc(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ id: 3 })] }] }))).toBeNull();
    expect(parseSetupDoc(doc({ questions: [{ id: 1, passage: "", subquestions: [sub({ id: null, rubric: [{ id: 9, name: "a", description: "b", points: 1, aiSuggested: false }] })] }] }))).toBeNull();
  });

  it("모양이 틀리면 null", () => {
    expect(parseSetupDoc(null)).toBeNull();
    expect(parseSetupDoc({ ...doc(), questions: "x" })).toBeNull();
    expect(parseSetupDoc({ ...doc(), questions: Array.from({ length: 21 }, () => ({ id: null, passage: "", subquestions: [] })) })).toBeNull();
  });
});

describe("missingForSelection", () => {
  it("다 쓴 설정은 빈 배열", () => {
    expect(missingForSelection(doc(), rules)).toEqual([]);
  });

  it("문항이 없으면", () => {
    expect(missingForSelection(doc({ questions: [] }), rules)).toEqual([{ kind: "no_questions" }]);
  });

  it("빈 질문·묶음 없음·기준 없음·공통 질문 없음을 소문항 번호와 함께", () => {
    const m = missingForSelection(doc({ questions: [{ id: null, passage: "", subquestions: [sub(), sub({ prompt: "", bundle: null, rubric: [], commonFollowups: [] })] }] }), rules);
    expect(m).toEqual([
      { kind: "empty_prompt", q: 1, s: 2 },
      { kind: "no_bundle", q: 1, s: 2 },
      { kind: "no_rubric", q: 1, s: 2 },
      { kind: "no_common_followup", q: 1, s: 2 },
    ]);
  });

  it("기준 항목은 이름·설명이 필수", () => {
    const m = missingForSelection(doc({ questions: [{ id: null, passage: "", subquestions: [sub({ rubric: [{ id: null, name: "", description: "x", points: 1, aiSuggested: false }] })] }] }), rules);
    expect(m).toEqual([{ kind: "rubric_incomplete", q: 1, s: 1, r: 1 }]);
  });

  it("A 소문항에 조건 변화 공통 질문은 안 된다 (FRD 7절)", () => {
    const m = missingForSelection(
      doc({ questions: [{ id: null, passage: "", subquestions: [sub({ bundle: "A", commonFollowups: [{ id: null, kind: "condition_change", body: "만약…" }] })] }] }),
      rules,
    );
    expect(m).toContainEqual({ kind: "followup_kind_not_allowed", q: 1, s: 1, f: 1, bundle: "A", followupKind: "condition_change" });
  });
});

describe("sameExceptBundles", () => {
  it("묶음만 다르면 같다, 다른 것이 바뀌면 다르다", () => {
    const a = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, bundle: "B" })] }] });
    const b = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, bundle: "C" })] }] });
    const c = doc({ questions: [{ id: 1, passage: "p 고침", subquestions: [sub({ id: 2, bundle: "B" })] }] });
    expect(sameExceptBundles(a, b)).toBe(true);
    expect(sameExceptBundles(a, c)).toBe(false);
    expect(sameExceptBundles(a, { ...a, durationMinutes: 90 })).toBe(false);
  });
});

function fakeRepo(init: { status?: "draft" | "checking" | "ready" | null; current?: SetupDoc; result?: Awaited<ReturnType<SetupRepo["save"]>> } = {}) {
  const calls: { examId: number; doc: SetupDoc; bundlesOnly: boolean }[] = [];
  const repo: SetupRepo = {
    async findExam() {
      return init.status === null ? null : { status: init.status ?? "draft", rules };
    },
    async loadDoc() {
      return init.current ?? doc();
    },
    async save(examId, d, bundlesOnly) {
      calls.push({ examId, doc: d, bundlesOnly });
      return init.result ?? { ok: true };
    },
  };
  return { repo, calls };
}

describe("saveSetupCore", () => {
  it("작성 중이면 전부 저장하고, 빈 공통 질문 칸은 버린다", async () => {
    const { repo, calls } = fakeRepo();
    const d = doc({ questions: [{ id: null, passage: "", subquestions: [sub({ commonFollowups: [{ id: null, kind: "reason", body: "  " }] })] }] });
    expect(await saveSetupCore({ examId: 7, doc: d }, repo)).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].bundlesOnly).toBe(false);
    expect(calls[0].doc.questions[0].subquestions[0].commonFollowups).toEqual([]);
  });

  it("안 보이는 시험은 not_found, 맞지 않는 값은 invalid (저장하지 않음)", async () => {
    const hidden = fakeRepo({ status: null });
    expect(await saveSetupCore({ examId: 7, doc: doc() }, hidden.repo)).toEqual({ ok: false, reason: "not_found" });
    const bad = fakeRepo();
    expect(await saveSetupCore({ examId: "7", doc: doc() }, bad.repo)).toEqual({ ok: false, reason: "invalid" });
    expect(await saveSetupCore({ examId: 7, doc: { ...doc(), durationMinutes: 0 } }, bad.repo)).toEqual({ ok: false, reason: "invalid" });
    expect(hidden.calls.length + bad.calls.length).toBe(0);
  });

  it("점검 중: 묶음만 바뀌었으면 묶음만 저장", async () => {
    const current = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, bundle: "B", rubric: [], commonFollowups: [] })] }] });
    const next = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, bundle: "C", rubric: [], commonFollowups: [] })] }] });
    const { repo, calls } = fakeRepo({ status: "checking", current });
    expect(await saveSetupCore({ examId: 7, doc: next }, repo)).toEqual({ ok: true });
    expect(calls[0].bundlesOnly).toBe(true);
  });

  it("점검 중: 다른 것이 바뀌었으면 locked, 묶음을 비우면 invalid", async () => {
    const current = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, rubric: [], commonFollowups: [] })] }] });
    const changed = fakeRepo({ status: "checking", current });
    expect(await saveSetupCore({ examId: 7, doc: { ...current, title: "고침" } }, changed.repo)).toEqual({ ok: false, reason: "locked" });
    const emptied = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, bundle: null, rubric: [], commonFollowups: [] })] }] });
    expect(await saveSetupCore({ examId: 7, doc: emptied }, changed.repo)).toEqual({ ok: false, reason: "invalid" });
    expect(changed.calls).toHaveLength(0);
  });

  it("점검 중: 새 묶음이 이미 저장된 공통 질문의 유형을 허용하지 않으면 followup_kind (B → A에 조건 변화 질문)", async () => {
    const fu = [{ id: 9, kind: "condition_change" as const, body: "조건이 바뀌면?" }];
    const current = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, bundle: "B", rubric: [], commonFollowups: fu })] }] });
    const next = doc({ questions: [{ id: 1, passage: "p", subquestions: [sub({ id: 2, bundle: "A", rubric: [], commonFollowups: fu })] }] });
    const { repo, calls } = fakeRepo({ status: "checking", current });
    expect(await saveSetupCore({ examId: 7, doc: next }, repo)).toEqual({ ok: false, reason: "followup_kind" });
    expect(calls).toHaveLength(0);
  });

  it("준비 완료 이후는 locked", async () => {
    const { repo, calls } = fakeRepo({ status: "ready" });
    expect(await saveSetupCore({ examId: 7, doc: doc() }, repo)).toEqual({ ok: false, reason: "locked" });
    expect(calls).toHaveLength(0);
  });

  it("DB가 막은 이유를 그대로 돌려준다", async () => {
    const { repo } = fakeRepo({ result: { ok: false, reason: "stale" } });
    expect(await saveSetupCore({ examId: 7, doc: doc() }, repo)).toEqual({ ok: false, reason: "stale" });
  });
});

describe("classifySetupError", () => {
  it("save_exam_setup 오류 문구를 이유로", () => {
    expect(classifySetupError("save_exam_setup: exam is checking, content is locked")).toBe("locked");
    expect(classifySetupError("save_exam_setup: exam is open, bundles are locked")).toBe("locked");
    expect(classifySetupError("exam content is locked: UPDATE on public.questions (exam status ready)")).toBe("locked");
    expect(classifySetupError("save_exam_setup: question 3 is not in exam 4")).toBe("stale");
    expect(classifySetupError("save_exam_setup: subquestion 4 is not under question 6")).toBe("stale");
    expect(classifySetupError("save_exam_setup: a subquestion with leak checks cannot be deleted")).toBe("leak_checked");
    expect(classifySetupError("save_exam_setup: exam 9 not found")).toBe("not_found");
    expect(classifySetupError("connection reset")).toBeNull();
  });
});

describe("toSetupPayload / buildSetupDoc", () => {
  it("DB 함수 모양으로 바꾼다", () => {
    expect(toSetupPayload(doc())[0].subquestions[0]).toMatchObject({
      char_limit: 400,
      ai_question_limit: 10,
      bundle: "B",
      rubric: [{ name: "개념 적용", points: 5, ai_suggested: false }],
      common_followups: [{ kind: "reason" }],
    });
  });

  it("읽은 줄은 position, 같으면 id 순. 공통 질문만, id 순", () => {
    const d = buildSetupDoc({ title: "t", durationMinutes: 60 }, [
      { id: 5, position: 2, passage: "둘째", subquestions: [] },
      {
        id: 9,
        position: 1,
        passage: "첫째",
        subquestions: [
          {
            id: 3,
            position: 1,
            prompt: "q",
            charLimit: 400,
            bundle: "B",
            aiQuestionLimit: 10,
            rubric: [
              { id: 8, position: 1, name: "나", description: "", points: 1, aiSuggested: false },
              { id: 7, position: 1, name: "가", description: "", points: 2, aiSuggested: true },
            ],
            followups: [
              { id: 12, kind: "reason", body: "둘째 공통", isCommon: true },
              { id: 11, kind: "reason", body: "AI 샘플", isCommon: false },
              { id: 10, kind: "reason", body: "첫 공통", isCommon: true },
            ],
          },
        ],
      },
    ]);
    expect(d.questions.map((q) => q.passage)).toEqual(["첫째", "둘째"]);
    expect(d.questions[0].subquestions[0].rubric.map((r) => [r.name, r.aiSuggested])).toEqual([
      ["가", true],
      ["나", false],
    ]);
    expect(d.questions[0].subquestions[0].commonFollowups.map((f) => f.body)).toEqual(["첫 공통", "둘째 공통"]);
  });
});
