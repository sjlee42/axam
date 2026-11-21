// [코드 넣기]: 제시문 칸의 선택 영역(없으면 커서 위치)을 ``` 로 감싼다.
import { describe, expect, it } from "vitest";

import { wrapInCodeFence } from "./code-insert";

describe("코드 넣기", () => {
  it("선택한 줄들을 ``` 로 감싸고, 감싼 코드를 선택한 채로 둔다", () => {
    const text = "앞 글\nx = 1\n    y = 2\n뒤 글";
    const start = text.indexOf("x");
    const end = text.indexOf("\n뒤");
    const out = wrapInCodeFence(text, start, end);
    expect(out.text).toBe("앞 글\n```\nx = 1\n    y = 2\n```\n뒤 글");
    expect(out.text.slice(out.selectionStart, out.selectionEnd)).toBe("x = 1\n    y = 2");
  });

  it("줄 가운데서 고르면 펜스가 줄 처음에 오도록 앞뒤로 줄을 바꾼다", () => {
    const text = "코드: print(1) 끝";
    const out = wrapInCodeFence(text, 4, 12);
    expect(out.text).toBe("코드: \n```\nprint(1)\n```\n 끝");
  });

  it("고른 것이 없으면 커서 자리에 빈 코드 블록을 넣고 커서를 그 안에 둔다", () => {
    const out = wrapInCodeFence("앞 글\n뒤", 4, 4);
    expect(out.text).toBe("앞 글\n```\n\n```\n뒤");
    expect(out.selectionStart).toBe("앞 글\n```\n".length);
    expect(out.selectionEnd).toBe(out.selectionStart);
  });

  it("빈 칸에 넣어도 펜스 앞에 빈 줄을 만들지 않는다", () => {
    expect(wrapInCodeFence("", 0, 0).text).toBe("```\n\n```");
  });

  it("고른 코드에 ``` 가 들어 있으면 더 긴 펜스로 감싸 안쪽에서 닫히지 않게 한다", () => {
    const out = wrapInCodeFence("```\nx\n```", 0, 9);
    expect(out.text).toBe("````\n```\nx\n```\n````");
  });
});
