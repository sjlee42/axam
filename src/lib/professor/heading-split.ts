// md·html 강의자료를 절로 나눈다 (약속_강의자료글자 0절). AI 없이 등록할 때 바로 글자를 넣는다. 순수 함수, 의존성 없음.
//
// - 문서 안에 실제로 있는 제목 중 가장 높은 단계에서 나눈다 (h1이 없으면 h2 …).
// - 첫 제목 앞 글은 따로 절 1이 된다. 제목이 하나도 없으면 문서 전체가 절 1개다.
// - 빈 절은 만들지 않는다. 제목만 있고 내용이 없는 절은 제목을 다음 절 앞에 붙인다 (마지막이면 버린다).
// - md: 코드 블록(``` ~~~) 안의 #은 제목이 아니다. # 제목과 밑줄(===, ---) 제목을 둘 다 본다.
// - html: 주석과 <pre> 안의 제목은 제목이 아니다. script·style과 data: 주소는 지우고 나머지 원문을 그대로 둔다.

/** 등록 때 converted_by에 적는 값. 나누는 규칙을 바꾸면 버전을 올린다. */
export const HEADING_SPLIT_VERSION = "heading-split-v1";

type Heading = { at: number; level: number };

/** 원문을 제목 위치에서 자른다. at은 그 제목이 시작하는 글자 위치, isBlank는 제목 줄을 뺀 내용이 비었는지. */
function cut(text: string, headings: Heading[], isBlank: (section: string, headingAt: number) => boolean): string[] {
  if (headings.length === 0) return text.trim() === "" ? [] : [text.trim()];
  const top = Math.min(...headings.map((h) => h.level));
  const starts = headings.filter((h) => h.level === top).map((h) => h.at);
  const sections: string[] = [];
  const preamble = text.slice(0, starts[0]);
  if (!isBlank(preamble, -1)) sections.push(preamble.trim());
  let carry = "";
  starts.forEach((start, i) => {
    const raw = text.slice(start, starts[i + 1] ?? text.length);
    if (isBlank(raw, 0)) {
      carry += raw.trimEnd() + "\n\n";
      return;
    }
    sections.push((carry + raw).trim());
    carry = "";
  });
  return sections;
}

// ---------- md ----------

const ATX = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

export function splitMarkdown(source: string): string[] {
  const text = source.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const offsets: number[] = [];
  let pos = 0;
  for (const line of lines) {
    offsets.push(pos);
    pos += line.length + 1;
  }
  const headings: Heading[] = [];
  const inCode: boolean[] = [];
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const f = FENCE.exec(line);
    if (fence) {
      inCode[i] = true;
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
      return;
    }
    if (f) {
      fence = f[1];
      inCode[i] = true;
      return;
    }
    const atx = ATX.exec(line);
    if (atx) {
      headings.push({ at: offsets[i], level: atx[1].length });
      return;
    }
    // 밑줄 제목: 바로 윗줄이 비지 않은 일반 글이어야 한다 (빈 줄 뒤의 ---는 구분선).
    const st = SETEXT.exec(line);
    const prev = lines[i - 1];
    if (st && i > 0 && !inCode[i - 1] && prev.trim() !== "" && !ATX.test(prev) && !SETEXT.test(prev)) {
      headings.push({ at: offsets[i - 1], level: st[1][0] === "=" ? 1 : 2 });
    }
  });
  headings.sort((a, b) => a.at - b.at);
  return cut(text, headings, (section, headingAt) => {
    const body = headingAt < 0 ? section : dropMdHeading(section);
    return body.trim() === "";
  });
}

/** 절 맨 앞의 제목(# 줄, 또는 글 + 밑줄 두 줄)을 뗀다. */
function dropMdHeading(section: string): string {
  const lines = section.split("\n");
  if (ATX.test(lines[0])) return lines.slice(1).join("\n");
  return lines.slice(2).join("\n");
}

// ---------- html ----------

const SCRIPT_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
/** 닫는 태그가 없는 script·style은 끝까지 지운다 (브라우저도 끝까지 스크립트로 읽는다). */
const UNCLOSED_SCRIPT_STYLE = /<(script|style)\b[\s\S]*$/i;
/** data: 주소 (data:[형식][;…],내용). 글 속의 "data: …"처럼 쉼표가 바로 오지 않는 말은 건드리지 않는다. */
const DATA_URL = /\bdata:(?:[\w.+-]+\/[\w.+-]+)?(?:;[^,\s"'<>]*)?,[^\s"'<>)]*/gi;
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const PRE = /<pre\b[\s\S]*?(?:<\/pre\s*>|$)/gi;
const HTML_HEADING = /<h([1-6])(?=[\s>/])/gi;

/** script·style·data: 주소를 지운 html 원문. */
export function cleanHtml(html: string): string {
  return html.replace(SCRIPT_STYLE, "").replace(UNCLOSED_SCRIPT_STYLE, "").replace(DATA_URL, "");
}

const blankOut = (s: string) => s.replace(/[^\n]/g, " ");

export function splitHtml(html: string): string[] {
  const text = cleanHtml(html.replace(/\r\n?/g, "\n"));
  // 주석과 <pre>를 같은 길이의 빈칸으로 가린 사본에서 제목 위치를 찾는다 (위치가 원문과 같다).
  const masked = text.replace(HTML_COMMENT, blankOut).replace(PRE, blankOut);
  const headings: Heading[] = [...masked.matchAll(HTML_HEADING)].map((m) => ({ at: m.index, level: Number(m[1]) }));
  return cut(text, headings, (section, headingAt) => {
    let rest = section.replace(HTML_COMMENT, "");
    if (headingAt >= 0) rest = rest.replace(/^<h([1-6])\b[\s\S]*?(?:<\/h\1\s*>|$)/i, "");
    return htmlText(rest).trim() === "";
  });
}

/** 태그를 뺀 글자 (빈 절인지 볼 때만 쓴다). */
function htmlText(html: string): string {
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/gi, " ");
}
