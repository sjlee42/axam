// 답안 문장 나누기 (B-3). 문장은 확인 질문의 인용과 하이라이트의 기준이다.
import { describe, expect, it } from "vitest";

import { splitSentences } from "./sentences";

describe("문장 나누기", () => {
  it("마침표·물음표·느낌표 뒤 공백에서 나눈다 (부호는 문장에 붙인다)", () => {
    expect(splitSentences("공정성이 깨졌다. 왜 그런가? 보상 때문이다!")).toEqual(["공정성이 깨졌다.", "왜 그런가?", "보상 때문이다!"]);
    expect(splitSentences("First point. Second point? Done.")).toEqual(["First point.", "Second point?", "Done."]);
  });

  it("중국어·전각 부호는 뒤에 공백이 없어도 나눈다", () => {
    expect(splitSentences("第一句。第二句！第三句？")).toEqual(["第一句。", "第二句！", "第三句？"]);
  });

  it("줄바꿈은 부호가 없어도 문장 끝이다", () => {
    expect(splitSentences("첫째 이유\n둘째 이유")).toEqual(["첫째 이유", "둘째 이유"]);
    expect(splitSentences("문단 하나.\n\n문단 둘.")).toEqual(["문단 하나.", "문단 둘."]);
  });

  it("숫자 속 점(3.5%)에서는 나누지 않는다", () => {
    expect(splitSentences("성과급을 3.5% 올린다. 효과는 작다.")).toEqual(["성과급을 3.5% 올린다.", "효과는 작다."]);
  });

  it("부호가 이어지면 하나로 본다", () => {
    expect(splitSentences("정말?! 그렇다... 끝.")).toEqual(["정말?!", "그렇다...", "끝."]);
  });

  it("닫는 따옴표·괄호는 앞 문장에 붙인다", () => {
    expect(splitSentences('팀원은 "평가 기준을 모르겠다." 그래서 떠난다.')).toEqual(['팀원은 "평가 기준을 모르겠다."', "그래서 떠난다."]);
    expect(splitSentences("(기대이론이다.) 다음 문장.")).toEqual(["(기대이론이다.)", "다음 문장."]);
  });

  it("마지막 문장은 부호가 없어도 남긴다", () => {
    expect(splitSentences("앞 문장. 마침표 없는 끝")).toEqual(["앞 문장.", "마침표 없는 끝"]);
  });

  it("앞뒤 공백을 지우고 빈 문장은 버린다. 빈 글이면 문장이 없다", () => {
    expect(splitSentences("   가.    나.   ")).toEqual(["가.", "나."]);
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("  \n\t ")).toEqual([]);
  });

  it("나눈 문장을 이으면 원문의 글자(공백 제외)가 빠짐없이 그대로 남는다", () => {
    const text = '팀장은 "결국 돈 문제"라고 했다. 하지만 3.5배 오른다고?! 아니다.\n자율성이 문제다';
    expect(splitSentences(text).join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
  });
  it("줄 앞 번호(1. 2.)는 나누지 않고 그 문장에 붙인다", () => {
    expect(splitSentences("1. 첫째 이유이다. 그래서 그렇다.\n  2. 둘째 이유이다.")).toEqual([
      "1. 첫째 이유이다.",
      "그래서 그렇다.",
      "2. 둘째 이유이다.",
    ]);
  });

  it("줄 가운데의 숫자 끝 문장은 그대로 나눈다", () => {
    expect(splitSentences("합계는 3. 다음 문장.")).toEqual(["합계는 3.", "다음 문장."]);
  });
});
