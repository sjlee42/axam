import { describe, expect, it } from "vitest";

import { SETUP_LIMITS as L, type SetupDoc } from "@/lib/professor/setup-core";

import {
  emptyRubric,
  fromForm,
  intOk,
  isBlankRubric,
  move,
  num,
  pointsOk,
  pointsTotal,
  suggestionRow,
  toForm,
  type RubricF,
} from "./setup-form-model";

const doc: SetupDoc = {
  title: "경제학 중간",
  durationMinutes: 90,
  questions: [
    {
      id: 1,
      passage: "제시문",
      subquestions: [
        {
          id: 11,
          prompt: "왜 그런가",
          charLimit: 400,
          bundle: "B",
          aiQuestionLimit: 10,
          rubric: [
            { id: 101, name: "근거", description: "자료를 인용", points: 2.5, aiSuggested: true },
            { id: null, name: "새 줄", description: "", points: 1, aiSuggested: false },
          ],
          commonFollowups: [{ id: 201, kind: "reason", body: "왜 그렇게 썼나요?" }],
        },
      ],
    },
  ],
};

const row = (points: string, extra: Partial<RubricF> = {}): RubricF => ({ ...emptyRubric(), points, ...extra });

describe("setup form model", () => {
  it("toForm → fromForm은 원래 설정으로 돌아온다", () => {
    expect(fromForm(toForm(doc))).toEqual(doc);
  });

  it("toForm은 숫자를 글로 바꾸고, 번호가 있는 줄은 번호로, 새 줄은 new- key를 붙인다", () => {
    const f = toForm(doc);
    expect(f.durationMinutes).toBe("90");
    const sub = f.questions[0].subquestions[0];
    expect([f.questions[0].key, sub.key, sub.rubric[0].key, sub.commonFollowups[0].key]).toEqual(["q-1", "s-11", "r-101", "f-201"]);
    expect(sub.rubric[0].points).toBe("2.5");
    expect(sub.rubric[1].key).toMatch(/^new-\d+$/);
  });

  it("fromForm은 빈 숫자 칸을 NaN으로 넘긴다 (검사에서 걸리게)", () => {
    const f = toForm(doc);
    const blank = { ...f, durationMinutes: "  " };
    expect(fromForm(blank).durationMinutes).toBeNaN();
    expect(num("")).toBeNaN();
    expect(num(" 3 ")).toBe(3);
  });

  it("숫자 칸 검사: intOk·pointsOk는 범위 안(배점은 소수 한 자리까지)만 받고, pointsTotal은 틀린 칸을 0으로 센다", () => {
    const { min, max } = L.durationMinutes;
    const checks: [string, (v: string) => boolean, string[], string[]][] = [
      ["intOk", (v) => intOk(v, min, max), [String(min), String(max)], ["", " ", String(min - 1), String(max + 1), "1.5", "abc"]],
      ["pointsOk", pointsOk, ["0", "2.5", "0.1", String(L.rubricPoints.max)], ["", "-0.1", "0.15", String(L.rubricPoints.max + 0.1), "x"]],
    ];
    for (const [name, ok, good, bad] of checks) {
      for (const v of good) expect(ok(v), `${name}(${JSON.stringify(v)})`).toBe(true);
      for (const v of bad) expect(ok(v), `${name}(${JSON.stringify(v)})`).toBe(false);
    }
    expect(pointsTotal([row("1.5"), row("2"), row(""), row("0.15")])).toBe(3.5);
  });

  it("isBlankRubric은 공백만 있는 줄도 빈 줄로 본다", () => {
    expect(isBlankRubric(row(" ", { name: " ", description: "\n" }))).toBe(true);
    expect(isBlankRubric(row("1"))).toBe(false);
  });

  it("suggestionRow는 AI 제안을 새 줄로 바꾸고, 배점이 없으면 빈 칸으로 둔다", () => {
    expect(suggestionRow({ name: "근거", description: "인용", points: null })).toMatchObject({ id: null, name: "근거", description: "인용", points: "", aiSuggested: true });
  });

  it("move는 새 목록을 돌려주고, 끝을 넘으면 그대로 둔다", () => {
    const list = ["a", "b", "c"];
    expect(move(list, 0, 1)).toEqual(["b", "a", "c"]);
    expect(list).toEqual(["a", "b", "c"]);
    expect(move(list, 0, -1)).toBe(list);
  });
});
