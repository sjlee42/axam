import { describe, expect, it } from "vitest";

import { exampleQuestions } from "./ai-examples";
import { t } from "./i18n";

const B = ["개념의 정의와 설명", "근거 자료 위치 안내"];
const C = ["개념의 정의와 설명", "근거 자료 위치 안내", "제시문과 관계없는 일반 예시"];
const D = ["개념의 정의와 설명", "근거 자료 위치 안내", "아이디어 여러 개 나열 (어느 것이 좋은지는 말하지 않음)"];

describe("시험 AI 예시 질문 (규칙표의 '해도 되는 것'에서)", () => {
  it("B 묶음: 개념 뜻 하나. 빈자리는 ○○, '근거 자료 위치 안내'는 예시를 만들지 않는다", () => {
    expect(exampleQuestions(B, t("ko"))).toEqual(["○○의 뜻을 설명해 줘"]);
  });

  it("C·D 묶음은 그 묶음 항목이 둘째로 붙는다", () => {
    expect(exampleQuestions(C, t("ko"))).toEqual(["○○의 뜻을 설명해 줘", "○○의 일반적인 예를 들어 줘"]);
    expect(exampleQuestions(D, t("ko"))[1]).toBe("○○에 대한 아이디어를 여러 개 나열해 줘");
  });

  it("AI가 꺼진 묶음(빈 목록)과 모르는 항목은 예시가 없다", () => {
    expect(exampleQuestions([], t("ko"))).toEqual([]);
    expect(exampleQuestions(["새로 생긴 항목"], t("ko"))).toEqual([]);
  });

  it("응시 언어로 나온다 (항목 이름은 규칙표의 한국어 그대로 맞춘다)", () => {
    expect(exampleQuestions(B, t("en"))).toEqual(["Explain what [term] means"]);
    expect(exampleQuestions(B, t("zh"))).toEqual(["请解释○○的意思"]);
  });
});
