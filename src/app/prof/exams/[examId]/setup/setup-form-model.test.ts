import { describe, expect, it } from "vitest";

import { SETUP_LIMITS as L, SUBQUESTION_DEFAULTS, type SetupDoc } from "@/lib/professor/setup-core";

import {
  emptyFollowup,
  emptyQuestion,
  emptyRubric,
  emptySub,
  fromForm,
  intOk,
  isBlankRubric,
  move,
  newKey,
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

  it("새 key는 매번 다르다", () => {
    const keys = new Set([newKey(), newKey(), emptyRubric().key, emptySub().key, emptyQuestion().key, emptyFollowup().key]);
    expect(keys.size).toBe(6);
  });

  it("intOk는 범위 안의 정수만 받는다", () => {
    const { min, max } = L.durationMinutes;
    expect(intOk(String(min), min, max)).toBe(true);
    expect(intOk(String(max), min, max)).toBe(true);
    for (const bad of ["", " ", String(min - 1), String(max + 1), "1.5", "abc"]) expect(intOk(bad, min, max)).toBe(false);
  });

  it("pointsOk는 범위 안이고 소수 한 자리까지만 받는다", () => {
    for (const good of ["0", "2.5", "0.1", String(L.rubricPoints.max)]) expect(pointsOk(good)).toBe(true);
    for (const bad of ["", "-0.1", "0.15", String(L.rubricPoints.max + 0.1), "x"]) expect(pointsOk(bad)).toBe(false);
  });

  it("pointsTotal은 맞지 않는 칸을 0으로 센다", () => {
    expect(pointsTotal([row("1.5"), row("2"), row(""), row("0.15")])).toBe(3.5);
    expect(pointsTotal([])).toBe(0);
  });

  it("빈 소문항은 기본값과 빈 기준 줄 하나, 근거 확인 질문 하나로 시작한다", () => {
    const s = emptySub();
    expect(s).toMatchObject({
      id: null,
      prompt: "",
      bundle: null,
      charLimit: String(SUBQUESTION_DEFAULTS.charLimit),
      aiQuestionLimit: String(SUBQUESTION_DEFAULTS.aiQuestionLimit),
    });
    expect(s.rubric).toHaveLength(1);
    expect(isBlankRubric(s.rubric[0])).toBe(true);
    expect(s.commonFollowups).toEqual([{ key: expect.any(String), id: null, kind: "reason", body: "" }]);
    expect(emptyQuestion().subquestions).toHaveLength(1);
    expect(emptyFollowup("condition_change").kind).toBe("condition_change");
  });

  it("isBlankRubric은 공백만 있는 줄도 빈 줄로 본다", () => {
    expect(isBlankRubric(row(" ", { name: " ", description: "\n" }))).toBe(true);
    expect(isBlankRubric(row("1"))).toBe(false);
    expect(isBlankRubric(row("", { name: "근거" }))).toBe(false);
  });

  it("suggestionRow는 AI 제안을 새 줄로 바꾸고, 배점이 없으면 빈 칸으로 둔다", () => {
    expect(suggestionRow({ name: "근거", description: "인용", points: 2 })).toMatchObject({ id: null, name: "근거", description: "인용", points: "2", aiSuggested: true });
    expect(suggestionRow({ name: "결론", description: "", points: null }).points).toBe("");
  });

  it("move는 새 목록을 돌려주고, 끝을 넘으면 그대로 둔다", () => {
    const list = ["a", "b", "c"];
    expect(move(list, 0, 1)).toEqual(["b", "a", "c"]);
    expect(move(list, 2, -1)).toEqual(["a", "c", "b"]);
    expect(list).toEqual(["a", "b", "c"]);
    expect(move(list, 0, -1)).toBe(list);
    expect(move(list, 2, 1)).toBe(list);
  });
});
