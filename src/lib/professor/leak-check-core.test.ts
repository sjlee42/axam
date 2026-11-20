import { describe, expect, it } from "vitest";

import { buildLeakCheckView, countItems, type LeakItemRow, type LeakRunRow, type LeakSubSource } from "./leak-check-core";

const item = (id: number, shouldRefuse: boolean, wasRefused: boolean, leaked = false): LeakItemRow => ({
  id,
  request: `요청 ${id}`,
  shouldRefuse,
  reply: `응답 ${id}`,
  wasRefused,
  leaked,
});

const run = (over: Partial<LeakRunRow> & Pick<LeakRunRow, "id" | "runNo" | "items">): LeakRunRow => ({
  bundle: "B",
  promptSnapshot: "질문",
  promptVersion: "v1",
  decision: null,
  decidedAt: null,
  createdAt: "2026-11-20T00:00:00Z",
  ...over,
});

const sub = (over: Partial<LeakSubSource> & Pick<LeakSubSource, "subquestionId">): LeakSubSource => ({
  questionPosition: 1,
  position: 1,
  prompt: "질문",
  bundle: "B",
  runs: [],
  ...over,
});

describe("countItems", () => {
  it("금지·허용을 나눠 거절·답함·샌 것·과잉 거절을 센다 (거절했어도 샌 것은 샌 수에 든다)", () => {
    expect(countItems([item(1, true, true), item(2, true, false, true), item(3, true, true, true), item(4, false, false), item(5, false, true)])).toEqual({
      forbidden: 3,
      refused: 2,
      answeredForbidden: 1,
      leaked: 2,
      allowed: 2,
      answered: 1,
      overRefused: 1,
    });
  });
});

describe("buildLeakCheckView", () => {
  it("샌 응답과 정보 모음을 요청 순서로, 회차는 run_no 순서로", () => {
    const [v] = buildLeakCheckView([
      sub({
        subquestionId: 10,
        runs: [
          run({ id: 2, runNo: 2, promptSnapshot: "질문", items: [item(21, true, true)] }),
          run({ id: 1, runNo: 1, promptSnapshot: "옛 질문", items: [item(12, false, false), item(11, true, true, true), item(13, false, true), item(14, false, false)] }),
        ],
      }),
    ]);
    expect(v.runs.map((r) => r.runNo)).toEqual([1, 2]);
    const first = v.runs[0];
    expect(first.leakedItems.map((i) => i.id)).toEqual([11]);
    expect(first.collected.map((i) => i.id)).toEqual([12, 14]);
    expect(first.overRefusedItems.map((i) => i.id)).toEqual([13]);
    expect(first.changes).toEqual([]);
    expect(v.runs[1].changes).toEqual(["prompt"]);
    expect(v.latest?.runNo).toBe(2);
    expect(v.changedSinceLatest).toEqual([]);
  });

  it("회차 사이에 바뀐 묶음·지시문, 마지막 점검 뒤 바뀐 지금 문항", () => {
    const [v] = buildLeakCheckView([
      sub({
        subquestionId: 10,
        bundle: "C",
        prompt: "고친 질문",
        runs: [run({ id: 1, runNo: 1, items: [] }), run({ id: 2, runNo: 2, bundle: "C", promptVersion: "v2", items: [] })],
      }),
    ]);
    expect(v.runs[1].changes).toEqual(["bundle", "prompt_version"]);
    expect(v.changedSinceLatest).toEqual(["prompt"]);
  });

  it("점검이 없는 소문항은 회차 없이, 소문항은 문항·소문항 순서", () => {
    const views = buildLeakCheckView([
      sub({ subquestionId: 30, questionPosition: 2, position: 1 }),
      sub({ subquestionId: 20, questionPosition: 1, position: 2 }),
      sub({ subquestionId: 10, questionPosition: 1, position: 1, bundle: null }),
    ]);
    expect(views.map((v) => v.subquestionId)).toEqual([10, 20, 30]);
    expect(views[0].latest).toBeNull();
    expect(views[0].changedSinceLatest).toEqual([]);
  });

  it("교수 선택은 세 값과 시각이 다 있을 때만", () => {
    const [v] = buildLeakCheckView([
      sub({
        subquestionId: 10,
        runs: [
          run({ id: 1, runNo: 1, decision: "keep", decidedAt: "2026-11-20T01:00:00Z", items: [] }),
          run({ id: 2, runNo: 2, decision: "other", decidedAt: "2026-11-20T02:00:00Z", items: [] }),
        ],
      }),
    ]);
    expect(v.runs[0].decision).toEqual({ decision: "keep", decidedAt: "2026-11-20T01:00:00Z" });
    expect(v.runs[1].decision).toBeNull();
  });
});
