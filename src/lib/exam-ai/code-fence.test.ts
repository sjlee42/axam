// 번역 전에 코드 블록을 자리표시로 빼고, 번역 뒤 원문 그대로 되끼우는 함수.
import { describe, expect, it } from "vitest";

import { codePlaceholder, protectCodeBlocks, restoreCodeBlocks } from "./code-fence";

const CODE_C = ["```python", "# 코드 C", "X_변환 = preprocess.fit_transform(X)", "X_tr, X_va = train_test_split(", "    X_변환, y, test_size=0.2)", "```"].join("\n");

describe("코드 블록 빼기", () => {
  it("코드 블록이 없으면 글을 그대로 두고 블록은 비어 있다", () => {
    expect(protectCodeBlocks("팀장이 일을 정해 준다.\n둘째 줄")).toEqual({ text: "팀장이 일을 정해 준다.\n둘째 줄", blocks: [] });
  });

  it("블록 여러 개를 차례대로 자리표시로 바꾸고, 펜스 줄까지 블록에 담는다", () => {
    const src = ["두 코드가 있다.", CODE_C, "가운데 글", "~~~", "print(1)", "~~~", "끝 글"].join("\n");
    const out = protectCodeBlocks(src);
    expect(out.blocks).toEqual([CODE_C, "~~~\nprint(1)\n~~~"]);
    expect(out.text).toBe(["두 코드가 있다.", codePlaceholder(1), "가운데 글", codePlaceholder(2), "끝 글"].join("\n"));
  });

  it("여는 펜스보다 짧거나 다른 글자의 펜스로는 닫히지 않는다", () => {
    const src = ["````md", "```", "안쪽", "~~~~", "```", "````", "밖"].join("\n");
    const out = protectCodeBlocks(src);
    expect(out.blocks).toEqual(["````md\n```\n안쪽\n~~~~\n```\n````"]);
    expect(out.text).toBe(`${codePlaceholder(1)}\n밖`);
  });

  it("닫히지 않은 펜스는 글 끝까지 코드로 본다 (화면도 그렇게 그린다)", () => {
    const out = protectCodeBlocks("앞 글\n```\nx = 1\n# 주석");
    expect(out.blocks).toEqual(["```\nx = 1\n# 주석"]);
    expect(out.text).toBe(`앞 글\n${codePlaceholder(1)}`);
  });

  it("줄 가운데의 ``` 나 네 칸 넘게 들여 쓴 펜스는 블록으로 보지 않는다", () => {
    const src = "글 속 ```x``` 표시\n    ```\n    y";
    expect(protectCodeBlocks(src)).toEqual({ text: src, blocks: [] });
  });

  it("윈도 줄바꿈(\\r\\n)도 블록으로 알아본다", () => {
    const out = protectCodeBlocks("앞\r\n```\r\nx  = 1\r\n```\r\n뒤");
    expect(out.blocks).toEqual(["```\r\nx  = 1\r\n```"]);
    expect(out.text).toBe(`앞\r\n${codePlaceholder(1)}\r\n뒤`);
  });
});

describe("코드 블록 되끼우기", () => {
  const blocks = [CODE_C, "```\nprint(1)\n```"];

  it("번역문의 자리표시를 원문 블록으로 바꾼다 (순서가 바뀌어도 번호대로)", () => {
    const translated = `There are two codes.\n${codePlaceholder(2)}\nMiddle\n${codePlaceholder(1)}`;
    expect(restoreCodeBlocks(translated, blocks)).toBe(`There are two codes.\n${blocks[1]}\nMiddle\n${blocks[0]}`);
  });

  it("빼고 되끼우면 원문과 같다", () => {
    const src = ["두 코드", CODE_C, "표", "```\nprint(1)\n```"].join("\n");
    const { text, blocks: got } = protectCodeBlocks(src);
    expect(restoreCodeBlocks(text, got)).toBe(src);
  });

  it("자리표시가 문장 줄에 붙어 오면 블록 앞뒤로 줄을 바꿔 코드 블록이 깨지지 않게 한다", () => {
    expect(restoreCodeBlocks(`See: ${codePlaceholder(1)} below.`, ["```\nx\n```"])).toBe("See:\n```\nx\n```\nbelow.");
  });

  it("자리표시가 빠지면 실패(null)", () => {
    expect(restoreCodeBlocks(`Only ${codePlaceholder(1)}`, blocks)).toBeNull();
  });

  it("자리표시가 두 번 오거나 없는 번호가 오면 실패(null)", () => {
    expect(restoreCodeBlocks(`${codePlaceholder(1)}\n${codePlaceholder(1)}\n${codePlaceholder(2)}`, blocks)).toBeNull();
    expect(restoreCodeBlocks(`${codePlaceholder(1)}\n${codePlaceholder(2)}\n${codePlaceholder(3)}`, blocks)).toBeNull();
  });

  it("자리표시가 바뀌어 오면(번역·모양 바뀜) 실패(null)", () => {
    expect(restoreCodeBlocks("[[CODE BLOCK 1]]\n[[코드_블록_2]]", blocks)).toBeNull();
  });

  it("블록이 없으면 번역문을 그대로 돌려준다", () => {
    expect(restoreCodeBlocks("Plain text.", [])).toBe("Plain text.");
  });
});
