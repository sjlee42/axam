// 교수가 받는 CSV 공통 (응시 코드 명단, 점수). 엑셀이 한글을 읽게 BOM을 붙이고, 줄바꿈은 CRLF.
// 값에 쉼표·따옴표·줄바꿈이 있으면 따옴표로 감싼다. =·+·-·@로 시작하는 글은 엑셀이 수식으로 읽으므로 앞에 '를 붙인다.
// 숫자 칸(number)은 그대로 둔다 (음수 점수는 없지만, 숫자를 글로 바꾸면 엑셀에서 더할 수 없다).

export type CsvCell = string | number | null;

export function toCsv(lines: readonly (readonly CsvCell[])[]): string {
  const cell = (raw: CsvCell) => {
    if (raw === null) return "";
    if (typeof raw === "number") return String(raw);
    const v = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  return "﻿" + lines.map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
}
