// [코드 넣기] (제시문 칸, passage-field.tsx). 마크다운을 모르는 교수도 코드가 그대로 보이게 한다.
// 선택 영역(없으면 커서 위치)을 ``` 펜스로 감싼다. 펜스는 늘 줄 처음에 오게 앞뒤로 줄을 바꾼다.

export type WrapResult = { text: string; selectionStart: number; selectionEnd: number };

const MIN_FENCE = 3;

/** 고른 글에 든 가장 긴 백틱 줄보다 하나 길게 (안쪽 ``` 에서 블록이 닫히지 않게). */
function fenceFor(code: string): string {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(MIN_FENCE, longest + 1));
}

export function wrapInCodeFence(text: string, start: number, end: number): WrapResult {
  const picked = text.slice(start, end);
  // 줄 끝까지 고르면 끝 줄바꿈은 코드 밖에 둔다 (닫는 펜스 앞에 빈 줄이 생기지 않게).
  const code = picked.endsWith("\n") ? picked.slice(0, -1) : picked;
  const before = text.slice(0, start);
  const after = text.slice(start + code.length);
  const fence = fenceFor(code);
  const lead = before === "" || before.endsWith("\n") ? "" : "\n";
  const trail = after === "" || after.startsWith("\n") ? "" : "\n";
  const opening = `${before}${lead}${fence}\n`;
  return {
    // 고른 것이 없으면 펜스 사이에 빈 줄 하나가 남고, 커서가 그 줄에 선다.
    text: `${opening}${code}\n${fence}${trail}${after}`,
    selectionStart: opening.length,
    selectionEnd: opening.length + code.length,
  };
}
