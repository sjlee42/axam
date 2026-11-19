// 답안 문장 나누기. 순수 함수 (server-only·next/*·"@/" 경로 금지): 앱과 스크립트가 같이 쓴다.
// 문장은 확인 질문의 인용과 하이라이트의 기준이라, 나눈 문장을 이으면 원문 글자가 빠짐없이 남아야 한다.
//
// 규칙
//   * 줄바꿈은 문장 끝이다.
//   * . ? ! … 는 뒤에 공백이 오거나 줄 끝일 때만 문장 끝이다 (3.5% 같은 숫자 속 점은 나누지 않는다).
//   * 。？！ 는 뒤에 공백이 없어도 문장 끝이다 (중국어).
//   * 이어진 부호(?!, ...)는 하나로 보고, 바로 뒤 닫는 따옴표·괄호는 앞 문장에 붙인다.
//   * 줄 앞 번호(1. 2.)는 문장이 아니라 그 줄 첫 문장의 머리다. 약어(p. 12, e.g.)는 예외로 두지 않는다.

const TERMINAL = /[.?!…。？！]/;
const CJK_TERMINAL = /[。？！]/;
const CLOSER = /["'”’)\]」』）》]/;
const LIST_NUMBER = /^\s*\d{1,3}\.$/;

function splitLine(line: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < line.length) {
    if (!TERMINAL.test(line[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < line.length && TERMINAL.test(line[j])) j++;
    const cjk = CJK_TERMINAL.test(line.slice(i, j));
    while (j < line.length && CLOSER.test(line[j])) j++;
    const isListNumber = out.length === 0 && LIST_NUMBER.test(line.slice(start, j));
    if (!isListNumber && (cjk || j === line.length || /\s/.test(line[j]))) {
      out.push(line.slice(start, j));
      start = j;
    }
    i = j;
  }
  out.push(line.slice(start));
  return out;
}

export function splitSentences(text: string): string[] {
  return text
    .split(/\r?\n/)
    .flatMap(splitLine)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
