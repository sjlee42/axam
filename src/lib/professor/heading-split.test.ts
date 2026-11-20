import { describe, expect, it } from "vitest";

import { cleanHtml, splitHtml, splitMarkdown } from "./heading-split";

describe("splitMarkdown", () => {
  it("가장 높은 제목 단계에서 나누고, 아래 단계는 그 절 안에 둔다", () => {
    const md = "## 1장\n가\n### 1.1\n나\n## 2장\n다\n";
    expect(splitMarkdown(md)).toEqual(["## 1장\n가\n### 1.1\n나", "## 2장\n다"]);
  });

  it("첫 제목 앞 글은 따로 절 1, 제목이 없으면 통째로 한 절, 빈 문서는 절 없음", () => {
    expect(splitMarkdown("머리말\n\n# 가\n본문")).toEqual(["머리말", "# 가\n본문"]);
    expect(splitMarkdown("제목 없는 글\n둘째 줄")).toEqual(["제목 없는 글\n둘째 줄"]);
    expect(splitMarkdown(" \n\n")).toEqual([]);
  });

  it("제목만 있는 절은 다음 절 앞에 붙이고, 마지막이면 버린다", () => {
    expect(splitMarkdown("# 1부\n\n# 1장\n본문\n# 끝\n")).toEqual(["# 1부\n\n# 1장\n본문"]);
  });

  it("코드 블록 안의 #은 제목이 아니다 (``` ~~~, 닫는 울타리는 같은 글자·같거나 긴 길이)", () => {
    const md = "# 가\n````py\n# 주석\n```\n# 아직 코드\n````\n본문\n~~~\n# 물결 코드\n~~~\n# 나\n끝";
    expect(splitMarkdown(md)).toEqual(["# 가\n````py\n# 주석\n```\n# 아직 코드\n````\n본문\n~~~\n# 물결 코드\n~~~", "# 나\n끝"]);
  });

  it("#뒤에 빈칸이 없거나 네 칸 들여 쓴 줄은 제목이 아니다", () => {
    expect(splitMarkdown("#태그\n    # 들여쓴 코드\n글")).toEqual(["#태그\n    # 들여쓴 코드\n글"]);
  });

  it("밑줄 제목(=== h1, --- h2)도 제목이고, 빈 줄 뒤의 ---는 구분선이다", () => {
    const md = "가 제목\n===\n본문\n\n---\n\n나 제목\n===\n끝";
    expect(splitMarkdown(md)).toEqual(["가 제목\n===\n본문\n\n---", "나 제목\n===\n끝"]);
    expect(splitMarkdown("## 작은\n글\n큰 제목\n===\n본문")).toEqual(["## 작은\n글", "큰 제목\n===\n본문"]);
  });

  it("CRLF 줄바꿈도 같다", () => {
    expect(splitMarkdown("# 가\r\n본문\r\n# 나\r\n끝")).toEqual(["# 가\n본문", "# 나\n끝"]);
  });
});

describe("splitHtml", () => {
  it("가장 높은 hN에서 나누고 원문 태그를 그대로 둔다", () => {
    const html = "<html><body><h2>가</h2><p>하나</p><h3>작은</h3><p>둘</p><h2 class='x'>나</h2><p>셋</p></body></html>";
    // 글자 없는 머리(<html><body>)는 빈 절이라 만들지 않는다
    expect(splitHtml(html)).toEqual(["<h2>가</h2><p>하나</p><h3>작은</h3><p>둘</p>", "<h2 class='x'>나</h2><p>셋</p></body></html>"]);
  });

  it("첫 제목 앞에 글이 있으면 절 1, 없으면 만들지 않는다", () => {
    expect(splitHtml("<title>강의</title><h1>가</h1>본문")).toEqual(["<title>강의</title>", "<h1>가</h1>본문"]);
    expect(splitHtml("<p>제목 없음</p>")).toEqual(["<p>제목 없음</p>"]);
  });

  it("주석과 <pre> 안의 제목으로는 나누지 않는다 (주석은 원문에 남는다)", () => {
    const html = "<h1>가</h1><!-- <h1>숨은</h1> --><pre><h1>코드</h1></pre><p>본문</p><h1>나</h1><p>끝</p>";
    expect(splitHtml(html)).toEqual(["<h1>가</h1><!-- <h1>숨은</h1> --><pre><h1>코드</h1></pre><p>본문</p>", "<h1>나</h1><p>끝</p>"]);
  });

  it("제목만 있는 절은 다음 절에 붙인다 (빈칸·&nbsp;·주석만 있어도 빈 절)", () => {
    expect(splitHtml("<h1>1부</h1>&nbsp;<!-- x --><h1>1장</h1><p>본문</p>")).toEqual(["<h1>1부</h1>&nbsp;<!-- x -->\n\n<h1>1장</h1><p>본문</p>"]);
  });

  it("<header>·<hr>·<h7>은 제목이 아니다", () => {
    expect(splitHtml("<header>머리</header><hr><h7>x</h7><p>글</p>")).toEqual(["<header>머리</header><hr><h7>x</h7><p>글</p>"]);
  });
});

describe("cleanHtml", () => {
  it("script·style을 지운다 (대소문자, 속성, 닫지 않은 것까지)", () => {
    expect(cleanHtml("<p>a</p><SCRIPT type='x'>alert(1)</script ><style>p{}</style><p>b</p><script>끝까지")).toBe("<p>a</p><p>b</p>");
  });

  it("data: 주소는 지우고 글 속의 data: 낱말은 둔다", () => {
    expect(cleanHtml('<img src="data:image/png;base64,iVBOR=="><a href="data:,hi">x</a> input data: 3, metadata:')).toBe(
      '<img src=""><a href="">x</a> input data: 3, metadata:',
    );
  });
});
