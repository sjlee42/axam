// 주피터 노트북(.ipynb, nbformat 4)을 마크다운으로 바꾼다. AI 없음, 순수 함수, 의존성 없음.
// 바꾼 글은 md와 똑같이 splitMarkdown(heading-split)으로 절을 나눈다 (materials-core).
//
// - markdown 셀: 그대로. code 셀: 코드 블록 (언어는 metadata.kernelspec.language → language_info.name → python).
// - 출력: stream과 text/plain만 text 코드 블록 하나로 모은다. 셀 하나에 NOTEBOOK_OUTPUT_LIMIT자까지 싣고 나머지는 잘랐다고 적는다.
//   그림(image/*)은 "[그림 출력 생략]" 한 줄 (그림 옆에 붙는 text/plain은 "<Figure ...>"라 버린다). html·error 출력은 버린다.
// - raw 셀과 빈 셀은 버린다. 코드 안에 ```가 있으면 더 긴 울타리로 감싼다 (코드 안의 #이 절 제목이 되지 않게).

/** 등록 때 converted_by에 heading-split 버전과 함께 적는다. 바꾸는 규칙을 바꾸면 버전을 올린다. */
export const NOTEBOOK_MARKDOWN_VERSION = "notebook-md-v1";

/** 셀 하나의 출력 글자 상한. 실습 노트북 출력은 대개 몇 줄이고, 긴 표·반복 출력은 근거 자료로 쓸모가 적다. */
export const NOTEBOOK_OUTPUT_LIMIT = 2000;

const IMAGE_OMITTED = "[그림 출력 생략]";
const DEFAULT_LANGUAGE = "python";
/** 코드 블록 첫 줄에 넣어도 되는 언어 이름 (공백·줄바꿈·백틱이 없는 짧은 낱말). */
const LANGUAGE_RE = /^[A-Za-z0-9_+#.-]{1,30}$/;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** nbformat의 여러 줄 글자: 문자열 하나 또는 문자열 배열. 그 밖이면 null. */
function multiline(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v) && v.every((s) => typeof s === "string")) return v.join("");
  return null;
}

function languageOf(metadata: unknown): string {
  const meta = isObject(metadata) ? metadata : {};
  const candidates = [isObject(meta.kernelspec) ? meta.kernelspec.language : undefined, isObject(meta.language_info) ? meta.language_info.name : undefined];
  const found = candidates.find((c): c is string => typeof c === "string" && LANGUAGE_RE.test(c));
  return found ?? DEFAULT_LANGUAGE;
}

/** 글 안의 가장 긴 백틱 줄보다 하나 긴 울타리로 감싼다 (최소 3개). */
function fenced(body: string, info: string): string {
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${info}\n${body}\n${fence}`;
}

function truncated(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= NOTEBOOK_OUTPUT_LIMIT) return text;
  return `${chars.slice(0, NOTEBOOK_OUTPUT_LIMIT).join("")}\n… (출력 ${chars.length}자 중 앞 ${NOTEBOOK_OUTPUT_LIMIT}자만 실음)`;
}

/** 코드 셀의 출력 → [text 블록?, 그림 줄?]. */
function outputBlocks(outputs: unknown): string[] {
  if (!Array.isArray(outputs)) return [];
  const texts: string[] = [];
  let hasImage = false;
  for (const out of outputs) {
    if (!isObject(out)) continue;
    if (out.output_type === "stream") {
      const text = multiline(out.text);
      if (text) texts.push(text.trimEnd());
      continue;
    }
    if (!isObject(out.data)) continue;
    if (Object.keys(out.data).some((k) => k.startsWith("image/"))) {
      hasImage = true;
      continue;
    }
    const plain = multiline(out.data["text/plain"]);
    if (plain) texts.push(plain.trimEnd());
  }
  const joined = texts.filter((t) => t.trim() !== "").join("\n");
  return [...(joined ? [fenced(truncated(joined), "text")] : []), ...(hasImage ? [IMAGE_OMITTED] : [])];
}

/** 셀 하나 → 마크다운 조각들. 읽을 수 없는 셀이면 null. */
function cellBlocks(cell: unknown, language: string): string[] | null {
  if (!isObject(cell) || typeof cell.cell_type !== "string") return null;
  const source = multiline(cell.source);
  if (source === null) return null;
  const body = source.replace(/\r\n?/g, "\n").trim();
  if (cell.cell_type === "markdown") return body ? [body] : [];
  if (cell.cell_type === "code") return [...(body ? [fenced(body, language)] : []), ...outputBlocks(cell.outputs)];
  return []; // raw 등
}

/**
 * 노트북 JSON 글자 → 마크다운. JSON이 아니거나 nbformat 4가 아니거나 cells를 읽을 수 없으면 null.
 * 셀이 없거나 모두 비었으면 빈 글자 (등록 쪽에서 빈 파일과 같이 거절한다).
 */
export function notebookToMarkdown(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(parsed) || parsed.nbformat !== 4 || !Array.isArray(parsed.cells)) return null;
  const language = languageOf(parsed.metadata);
  const blocks: string[] = [];
  for (const cell of parsed.cells) {
    const part = cellBlocks(cell, language);
    if (part === null) return null;
    blocks.push(...part);
  }
  return blocks.join("\n\n");
}
