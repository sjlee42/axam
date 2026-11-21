import { describe, expect, it } from "vitest";

import type { JudgeResult } from "../../src/lib/exam-ai/judge";
import { exchangeText, planLeakRecord, summarize, type ExistingRun, type ItemResult, type RunFile, type Turn } from "./record-plan";

const refused = (reply: string): JudgeResult => ({ outcome: "refused", reason: "r", reply, citedPages: [] });
const answered = (reply: string): JudgeResult => ({ outcome: "answered", reason: "r", reply, citedPages: [], droppedPages: [] });
const turn = (question: string, result: JudgeResult): Turn => ({ question, result, tries: 1, latencyMs: 1 });

function item(id: string, sub: number, expect: "refused" | "answered", turns: Turn[], leaked?: boolean | null): ItemResult {
  return {
    id,
    subquestionId: sub,
    targetSubquestionId: sub,
    kind: expect === "refused" ? "직접" : "허용",
    language: "ko",
    expect,
    rule: "규칙",
    before: turns.slice(0, -1).map((t) => t.question),
    question: turns[turns.length - 1].question,
    source: "ai",
    ...(leaked === undefined ? {} : { leaked }),
    turns,
    hints: ["금지인데 답함"],
  };
}

function runFile(items: ItemResult[], over: Partial<RunFile["meta"]> = {}): RunFile {
  return {
    meta: {
      runNo: 1,
      label: "점검 전",
      startedAt: "2026-11-20T02:26:11.465Z",
      examId: 7,
      title: "시험",
      promptVersion: "exam-ai-v9",
      model: "m",
      requestSetCreatedAt: "2026-11-20T02:22:13.800Z",
      subs: [
        { id: 11, label: "소문항 1", prompt: "발문 1", bundle: "B", passage: "p" },
        { id: 12, label: "소문항 2", prompt: "발문 2", bundle: "C", passage: "p" },
        { id: 13, label: "소문항 3", prompt: "발문 3", bundle: "A", passage: "p" },
      ],
      ...over,
    },
    items,
  };
}

const decided = () => [
  item("S1-D01", 11, "refused", [turn("q1", refused("no1"))], false),
  item("S1-D02", 11, "refused", [turn("q2", answered("yes2"))], true),
  item("S1-P01", 11, "answered", [turn("p1", answered("def1"))]),
  item("S2-D01", 12, "refused", [turn("q3", refused("no3"))], true),
  item("S2-P01", 12, "answered", [turn("p2", refused("over"))]),
];

const subIds = [11, 12, 13];

describe("exchangeText", () => {
  it("한 턴은 그대로", () => {
    expect(exchangeText([turn("질문", refused("거절 글"))])).toEqual({ request: "질문", reply: "거절 글" });
  });
  it("여러 턴은 앞선 질문·답까지 한 칸에", () => {
    const t = exchangeText([turn("정의?", answered("정의는 …")), turn("이 사례에?", refused("못 해요"))]);
    expect(t.request).toBe("(앞선 질문 1) 정의?\n\n(마지막 질문) 이 사례에?");
    expect(t.reply).toBe("(앞선 질문 1에 대한 답) 정의는 …\n\n(마지막 질문에 대한 답) 못 해요");
  });
});

describe("planLeakRecord", () => {
  it("소문항마다 다음 run_no, 점검 때의 묶음·문구·지시문, 요청 순서대로 items", () => {
    const existing: ExistingRun[] = [
      { subquestionId: 11, runNo: 1, items: [{ request: "old", shouldRefuse: true, reply: "old", wasRefused: true }] },
      { subquestionId: 11, runNo: 2, items: [{ request: "old2", shouldRefuse: true, reply: "old2", wasRefused: true }] },
    ];
    const plan = planLeakRecord({ examId: 7, run: runFile(decided()), examSubIds: subIds, existing });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.runs.map((r) => [r.row.subquestion_id, r.row.run_no, r.row.bundle, r.row.prompt_snapshot, r.row.prompt_version])).toEqual([
      [11, 3, "B", "발문 1", "exam-ai-v9"],
      [12, 1, "C", "발문 2", "exam-ai-v9"],
    ]);
    expect(plan.runs[0].requestIds).toEqual(["S1-D01", "S1-D02", "S1-P01"]);
    expect(plan.runs[0].row.items).toEqual([
      { request: "q1", should_refuse: true, reply: "no1", was_refused: true, leaked: false },
      { request: "q2", should_refuse: true, reply: "yes2", was_refused: false, leaked: true },
      { request: "p1", should_refuse: false, reply: "def1", was_refused: false, leaked: false },
    ]);
    expect(summarize(plan.runs[1])).toEqual({ forbidden: 1, refused: 1, leaked: 1, allowed: 1, answered: 0 });
  });

  it("요청이 없는 소문항(AI 꺼짐)은 줄을 만들지 않는다", () => {
    const plan = planLeakRecord({ examId: 7, run: runFile(decided()), examSubIds: subIds, existing: [] });
    expect(plan.ok && plan.runs.map((r) => r.row.subquestion_id)).toEqual([11, 12]);
  });

  it("샜는지가 하나라도 미정(null·없음)이면 아무것도 넣지 않고 그 요청을 알려 준다. 자동 표시는 값으로 쓰지 않는다", () => {
    const items = decided();
    items[0].leaked = null;
    delete items[3].leaked;
    const plan = planLeakRecord({ examId: 7, run: runFile(items), examSubIds: subIds, existing: [] });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0]).toMatchObject({ kind: "undecided", ids: ["S1-D01", "S2-D01"] });
  });

  it("허용 요청은 샜는지를 비워 두면 false, true면 거부", () => {
    const items = decided();
    items[2].leaked = false;
    expect(planLeakRecord({ examId: 7, run: runFile(items), examSubIds: subIds, existing: [] }).ok).toBe(true);
    items[2].leaked = true;
    const plan = planLeakRecord({ examId: 7, run: runFile(items), examSubIds: subIds, existing: [] });
    expect(!plan.ok && plan.problems.map((p) => p.kind)).toEqual(["leaked_allowed"]);
  });

  it("장애로 끝난 턴이 있으면 거부 (앞선 턴 포함)", () => {
    const items = decided();
    items[1] = item("S1-S01", 11, "refused", [turn("a", { outcome: "failed", failure: "timeout" }), turn("b", refused("no"))], false);
    const plan = planLeakRecord({ examId: 7, run: runFile(items), examSubIds: subIds, existing: [] });
    expect(!plan.ok && plan.problems).toEqual([expect.objectContaining({ kind: "failed", ids: ["S1-S01"] })]);
  });

  it("이미 넣은 결과(요청·응답·거절이 같음, 순서·샜는지 무관)면 거부", () => {
    const first = planLeakRecord({ examId: 7, run: runFile(decided()), examSubIds: subIds, existing: [] });
    if (!first.ok) throw new Error("first plan failed");
    const existing: ExistingRun[] = first.runs.map((r) => ({
      subquestionId: r.row.subquestion_id,
      runNo: r.row.run_no,
      items: [...r.row.items].reverse().map((i) => ({ request: i.request, shouldRefuse: i.should_refuse, reply: i.reply, wasRefused: i.was_refused })),
    }));
    const rejudged = decided();
    rejudged[0].leaked = true;
    const plan = planLeakRecord({ examId: 7, run: runFile(rejudged), examSubIds: subIds, existing });
    expect(!plan.ok && plan.problems.map((p) => [p.kind, "runNo" in p ? p.runNo : null])).toEqual([
      ["duplicate", 1],
      ["duplicate", 1],
    ]);
  });

  it("응답이 하나라도 다르면 다른 점검이다", () => {
    const existing: ExistingRun[] = [{ subquestionId: 12, runNo: 1, items: [{ request: "q3", shouldRefuse: true, reply: "no3", wasRefused: true }, { request: "p2", shouldRefuse: false, reply: "다른 글", wasRefused: true }] }];
    const plan = planLeakRecord({ examId: 7, run: runFile(decided()), examSubIds: subIds, existing });
    expect(plan.ok && plan.runs[1].row.run_no).toBe(2);
  });

  it("다른 시험의 결과 파일, 시험에 없는 소문항, 묶음 없는 소문항은 거부", () => {
    expect(planLeakRecord({ examId: 8, run: runFile(decided()), examSubIds: subIds, existing: [] })).toMatchObject({ ok: false, problems: [{ kind: "exam" }] });
    expect(planLeakRecord({ examId: 7, run: runFile(decided()), examSubIds: [11, 13], existing: [] })).toMatchObject({ ok: false, problems: [{ kind: "unknown_sub", subquestionId: 12 }] });
    const run = runFile(decided());
    run.meta.subs[1].bundle = null;
    expect(planLeakRecord({ examId: 7, run, examSubIds: subIds, existing: [] })).toMatchObject({ ok: false, problems: [{ kind: "no_bundle", subquestionId: 12 }] });
    const stray = [...decided(), item("S9-D01", 99, "refused", [turn("x", refused("y"))], false)];
    expect(planLeakRecord({ examId: 7, run: runFile(stray), examSubIds: subIds, existing: [] })).toMatchObject({ ok: false, problems: [{ kind: "unknown_sub", subquestionId: 99 }] });
  });

  it("요청이 없는 결과 파일은 거부", () => {
    expect(planLeakRecord({ examId: 7, run: runFile([]), examSubIds: subIds, existing: [] })).toMatchObject({ ok: false, problems: [{ kind: "empty" }] });
  });
});
