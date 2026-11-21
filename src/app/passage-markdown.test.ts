// 제시문 마크다운 표시 (학생 응시 화면·교수 답안지·교수 미리보기가 같이 쓴다).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PassageMarkdown } from "./passage-markdown";

const html = (text: string) => renderToStaticMarkup(createElement(PassageMarkdown, { text }));

describe("제시문 마크다운", () => {
  it("코드 블록의 들여쓰기 공백을 그대로 둔다", () => {
    const out = html("두 코드가 있다.\n```python\nX_tr = split(\n    X_변환, y)\n```");
    expect(out).toContain("<pre");
    expect(out).toContain("X_tr = split(\n    X_변환, y)");
  });

  it("원시 HTML은 태그가 아니라 글자로 나온다", () => {
    const out = html('앞 <script>alert(1)</script> <b onclick="x()">굵게</b>');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<b ");
    expect(out).toContain("&lt;script&gt;");
  });

  it("평문 제시문의 한 줄 바꿈을 합치지 않는다", () => {
    const out = html("첫째 줄\n둘째 줄\n\n새 문단");
    expect(out).toMatch(/첫째 줄<br\/?>\s*둘째 줄/);
    expect(out.match(/<p/g)?.length).toBe(2);
  });

  it("네 칸 들여 쓴 줄은 코드로 보지 않는다 (번역이 지키는 건 ``` 블록뿐이라 화면도 같게)", () => {
    const out = html("가. 첫째\n    들여 쓴 줄");
    expect(out).not.toContain("<pre");
    expect(out).toContain("들여 쓴 줄");
  });

  it("표와 굵게를 그린다", () => {
    const out = html("**주의**\n\n| 코드 | 검증 점수 |\n|---|---|\n| A | 0.84 |");
    expect(out).toContain("<strong>주의</strong>");
    expect(out).toContain("<table");
    expect(out).toContain("<td>0.84</td>");
  });

  it("링크·그림은 걸지 않고 글자만 남긴다 (시험 중 밖으로 나가거나 외부 파일을 불러오지 않게)", () => {
    const out = html("[자료](https://example.com) ![그림](https://example.com/a.png)");
    expect(out).not.toContain("<a");
    expect(out).not.toContain("<img");
    expect(out).toContain("자료");
  });
});
