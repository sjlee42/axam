// 번역에서 코드 블록을 지키는 함수 (FRD 4절: 코드 블록은 번역하지 않는다).
// 번역 전에 펜스 코드 블록(``` 또는 ~~~)을 자리표시로 빼고, 번역 뒤 원문 그대로 되끼운다.
// 모델 지시에만 기대지 않는다: 코드 주석·한글 변수명(X_변환)이 모델에 아예 가지 않는다.
// server-only·next/*·"@/" 경로를 쓰지 않는다.
//
// 펜스 규칙은 CommonMark를 따른다 (화면의 react-markdown이 같은 규칙으로 그린다).
//   * 여는 펜스: 줄 앞 공백 0~3칸 + ``` 또는 ~~~ 세 개 이상. 백틱 펜스의 뒷글(언어 이름)에는 백틱이 없어야 한다.
//   * 닫는 펜스: 같은 글자, 여는 펜스 이상 길이, 뒤에는 공백만.
//   * 닫히지 않으면 글 끝까지 코드다.
// 들여쓰기(4칸) 코드 블록과 줄 안의 `코드`는 빼지 않는다 (교수 화면은 [코드 넣기]로 펜스를 넣는다).

export type ProtectedText = {
  /** 코드 블록 자리에 자리표시가 들어간 글. 모델에는 이것만 간다. */
  text: string;
  /** 뺀 블록 (펜스 줄 포함). n번째 자리표시가 blocks[n-1]이다. */
  blocks: string[];
};

type Fence = { char: "`" | "~"; length: number };

const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const LINE_BREAK = /(\r?\n)/;
/** 번역문에서 찾는 자리표시. 번호만 다르다. */
const PLACEHOLDER = /\[\[CODE_BLOCK_(\d+)\]\]/g;
/** 되끼울 때: 자리표시 앞뒤의 같은 줄 공백까지 먹는다 (블록 앞뒤로 줄을 바꿔 넣으므로). */
const PLACEHOLDER_WITH_SPACES = /[ \t]*\[\[CODE_BLOCK_(\d+)\]\][ \t]*/g;

/** n번째(1부터) 코드 블록의 자리표시. 번역 지시문에도 이 모양을 알린다. */
export function codePlaceholder(n: number): string {
  return `[[CODE_BLOCK_${n}]]`;
}

function openingFence(line: string): Fence | null {
  const m = OPEN_FENCE.exec(line);
  if (!m) return null;
  const marker = m[1];
  const char = marker[0] as Fence["char"];
  if (char === "`" && m[2].includes("`")) return null;
  return { char, length: marker.length };
}

function closesFence(line: string, open: Fence): boolean {
  const m = CLOSE_FENCE.exec(line);
  return m !== null && m[1][0] === open.char && m[1].length >= open.length;
}

/**
 * 펜스 코드 블록을 자리표시로 뺀다. 줄바꿈(\n, \r\n)은 원문 그대로 둔다.
 * 원문의 글(코드 밖)에 자리표시와 같은 모양이 이미 있으면 되끼울 때 개수가 안 맞아 실패한다 (잘못 끼우지 않는다).
 */
export function protectCodeBlocks(text: string): ProtectedText {
  // [줄, 줄바꿈, 줄, 줄바꿈, …, 마지막 줄]: 짝수 자리가 줄이다.
  const parts = text.split(LINE_BREAK);
  const out: string[] = [];
  const blocks: string[] = [];
  let i = 0;
  while (i < parts.length) {
    const open = openingFence(parts[i]);
    if (!open) {
      out.push(parts[i], parts[i + 1] ?? "");
      i += 2;
      continue;
    }
    let close = i + 2;
    while (close < parts.length && !closesFence(parts[close], open)) close += 2;
    const last = Math.min(close, parts.length - 1);
    blocks.push(parts.slice(i, last + 1).join(""));
    out.push(codePlaceholder(blocks.length), parts[last + 1] ?? "");
    i = last + 2;
  }
  return { text: out.join(""), blocks };
}

/**
 * 번역문의 자리표시를 원문 블록으로 되끼운다. 자리표시가 블록마다 정확히 한 번씩 와야 한다.
 * 빠지거나, 겹치거나, 없는 번호가 오거나, 모양이 바뀌어(번역돼) 오면 null (반만 맞는 번역을 저장하지 않는다).
 * 자리표시가 문장 줄에 붙어 오면 블록 앞뒤로 줄을 바꿔 넣는다 (펜스는 줄 처음에 있어야 코드로 그려진다).
 */
export function restoreCodeBlocks(translated: string, blocks: readonly string[]): string | null {
  const found = [...translated.matchAll(PLACEHOLDER)].map((m) => Number(m[1]));
  const allOnce =
    found.length === blocks.length && new Set(found).size === found.length && found.every((n) => n >= 1 && n <= blocks.length);
  if (!allOnce) return null;
  if (blocks.length === 0) return translated;
  return translated.replace(PLACEHOLDER_WITH_SPACES, (match: string, n: string, offset: number) => {
    const before = offset > 0 ? translated[offset - 1] : "\n";
    const after = translated[offset + match.length] ?? "\n";
    const lead = before === "\n" ? "" : "\n";
    const trail = after === "\n" || after === "\r" ? "" : "\n";
    return `${lead}${blocks[Number(n) - 1]}${trail}`;
  });
}
