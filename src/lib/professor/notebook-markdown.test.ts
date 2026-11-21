import { describe, expect, it } from "vitest";

import { splitMarkdown } from "./heading-split";
import { NOTEBOOK_OUTPUT_LIMIT, notebookToMarkdown } from "./notebook-markdown";

type Cell = Record<string, unknown>;
const notebook = (cells: Cell[], metadata: Record<string, unknown> = {}, nbformat = 4) => JSON.stringify({ nbformat, nbformat_minor: 5, metadata, cells });
const md = (source: string | string[]): Cell => ({ cell_type: "markdown", metadata: {}, source });
const code = (source: string | string[], outputs: unknown[] = []): Cell => ({ cell_type: "code", metadata: {}, execution_count: null, source, outputs });

describe("notebookToMarkdown", () => {
  it("markdown 셀은 그대로, code 셀은 코드 블록, raw 셀은 버린다 (source가 줄 배열이어도)", () => {
    const text = notebook([md(["# 1주차\n", "\n", "설명"]), code("import numpy as np\nx = 1"), { cell_type: "raw", metadata: {}, source: "버릴 글" }, md("## 실습")]);
    expect(notebookToMarkdown(text)).toBe("# 1주차\n\n설명\n\n```python\nimport numpy as np\nx = 1\n```\n\n## 실습");
  });

  it("코드 언어는 kernelspec.language → language_info.name → python", () => {
    expect(notebookToMarkdown(notebook([code("x <- 1")], { kernelspec: { language: "R" } }))).toBe("```R\nx <- 1\n```");
    expect(notebookToMarkdown(notebook([code("SELECT 1")], { language_info: { name: "sql" } }))).toBe("```sql\nSELECT 1\n```");
    expect(notebookToMarkdown(notebook([code("x = 1")]))).toBe("```python\nx = 1\n```");
    // 코드 블록 첫 줄을 깨는 언어 이름은 쓰지 않는다
    expect(notebookToMarkdown(notebook([code("x = 1")], { kernelspec: { language: "py thon\n#" } }))).toBe("```python\nx = 1\n```");
  });

  it("출력은 stream·text/plain만 text 블록으로, 그림은 한 줄로 줄인다 (그림 옆 text/plain은 버린다)", () => {
    const outputs = [
      { output_type: "stream", name: "stdout", text: ["중앙값: 24\n", "p25: 22.25\n"] },
      { output_type: "execute_result", execution_count: 1, metadata: {}, data: { "text/plain": ["0.95"], "text/html": ["<b>0.95</b>"] } },
      { output_type: "display_data", metadata: {}, data: { "image/png": "iVBORw0KGgo=", "text/plain": ["<Figure size 640x480 with 1 Axes>"] } },
      { output_type: "error", ename: "ValueError", evalue: "x", traceback: ["\u001b[0;31m..."] },
    ];
    expect(notebookToMarkdown(notebook([code("print(1)", outputs)]))).toBe(
      "```python\nprint(1)\n```\n\n```text\n중앙값: 24\np25: 22.25\n0.95\n```\n\n[그림 출력 생략]",
    );
  });

  it("셀 하나의 출력이 길면 앞부분만 싣고 잘랐다고 적는다", () => {
    const long = "가".repeat(NOTEBOOK_OUTPUT_LIMIT + 50);
    const out = notebookToMarkdown(notebook([code("print(x)", [{ output_type: "stream", name: "stdout", text: long }])]))!;
    expect(out).toContain("가".repeat(NOTEBOOK_OUTPUT_LIMIT) + "\n… (출력 " + (NOTEBOOK_OUTPUT_LIMIT + 50) + "자 중 앞 " + NOTEBOOK_OUTPUT_LIMIT + "자만 실음)");
    expect(out).not.toContain("가".repeat(NOTEBOOK_OUTPUT_LIMIT + 1));
  });

  it("코드에 ``` 가 들어 있으면 더 긴 울타리로 감싼다", () => {
    expect(notebookToMarkdown(notebook([code('s = """\n```\n"""')]))).toBe('````python\ns = """\n```\n"""\n````');
  });

  it("빈 셀은 건너뛰고, 셀이 하나도 없거나 글자가 없으면 빈 글자", () => {
    expect(notebookToMarkdown(notebook([md("  "), code("", []), md("본문")]))).toBe("본문");
    expect(notebookToMarkdown(notebook([]))).toBe("");
  });

  it("코드 셀 안의 # 주석은 절 제목이 되지 않는다 (splitMarkdown에 넘긴 결과)", () => {
    const text = notebook([md("# 실습\n설명"), code("# 📌 §200-1 코드를 작성해주세요\nx = 1"), md("# 정리\n끝")]);
    expect(splitMarkdown(notebookToMarkdown(text)!)).toEqual(["# 실습\n설명\n\n```python\n# 📌 §200-1 코드를 작성해주세요\nx = 1\n```", "# 정리\n끝"]);
  });

  it("JSON이 아니거나, nbformat 4가 아니거나, cells가 배열이 아니면 null", () => {
    expect(notebookToMarkdown("{not json")).toBeNull();
    expect(notebookToMarkdown("[1, 2]")).toBeNull();
    expect(notebookToMarkdown(notebook([md("가")], {}, 3))).toBeNull();
    expect(notebookToMarkdown(JSON.stringify({ nbformat: 4, metadata: {} }))).toBeNull();
    expect(notebookToMarkdown(JSON.stringify({ nbformat: 4, cells: [{ cell_type: "markdown", source: 7 }] }))).toBeNull();
  });
});
