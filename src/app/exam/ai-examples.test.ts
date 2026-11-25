import { describe, expect, it } from "vitest";

import { exampleQuestions } from "./ai-examples";
import { t } from "./i18n";

const B = ["개념의 정의와 설명", "근거 자료 위치 안내"];
const C = ["개념의 정의와 설명", "근거 자료 위치 안내", "제시문과 관계없는 일반 예시"];
const D = ["개념의 정의와 설명", "근거 자료 위치 안내", "아이디어 여러 개 나열 (어느 것이 좋은지는 말하지 않음)"];

describe("시험 AI 예시 질문 (규칙표의 '해도 되는 것'에서)", () => {
  it("B 묶음: 개념 뜻, 자료 위치. 빈자리는 ○○", () => {
    expect(exampleQuestions(B, true, t("ko"))).toEqual(["○○의 뜻을 설명해 줘", "○○는 강의자료 어디에 있어?"]);
  });

  it("C·D 묶음은 그 묶음 항목이 셋째로 붙는다", () => {
    expect(exampleQuestions(C, true, t("ko"))[2]).toBe("○○의 일반적인 예를 들어 줘");
    expect(exampleQuestions(D, true, t("ko"))[2]).toBe("○○에 대한 아이디어를 여러 개 나열해 줘");
  });

  it("강의자료가 없으면 자료 위치 예시는 넣지 않는다", () => {
    expect(exampleQuestions(B, false, t("ko"))).toEqual(["○○의 뜻을 설명해 줘"]);
  });

  it("AI가 꺼진 묶음(빈 목록)과 모르는 항목은 예시가 없다", () => {
    expect(exampleQuestions([], true, t("ko"))).toEqual([]);
    expect(exampleQuestions(["새로 생긴 항목"], true, t("ko"))).toEqual([]);
  });

  it("응시 언어로 나온다 (항목 이름은 규칙표의 한국어 그대로 맞춘다)", () => {
    expect(exampleQuestions(B, true, t("en"))).toEqual(["Explain what [term] means", "Where is [term] in the course materials?"]);
    expect(exampleQuestions(B, true, t("zh"))[0]).toBe("请解释○○的意思");
  });
});
