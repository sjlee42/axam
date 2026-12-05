/**
 * 교수 답안지 단축키 및 소문항 보기 이동 규칙 (순수 함수).
 * 입력 칸(점수·메모·검색 등)에 커서가 있을 때는 Ctrl/⌘+Enter(저장하고 다음 미채점 학생)만 받고 나머지는 무시한다.
 */

export type SheetShortcutAction =
  | { kind: "sub"; delta: -1 | 1 }
  | { kind: "subIndex"; index: number }
  | { kind: "student"; delta: -1 | 1 }
  | { kind: "saveNext" };

export type ShortcutKeyEvent = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  inInput: boolean;
};

/** 키보드 이벤트를 답안지 동작으로 바꾼다. 해당 없으면 null. */
export function sheetShortcut(ev: ShortcutKeyEvent, subCount: number): SheetShortcutAction | null {
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key === "Enter") {
    return { kind: "saveNext" };
  }
  if (ev.inInput || ev.ctrlKey || ev.metaKey || ev.altKey) return null;

  switch (ev.key) {
    case "j":
    case "J":
    case "ArrowDown":
      return subCount > 1 ? { kind: "sub", delta: 1 } : null;
    case "k":
    case "K":
    case "ArrowUp":
      return subCount > 1 ? { kind: "sub", delta: -1 } : null;
    case "[":
      return { kind: "student", delta: -1 };
    case "]":
      return { kind: "student", delta: 1 };
    default:
      break;
  }

  if (subCount > 1 && ev.key.length === 1 && ev.key >= "1" && ev.key <= "9") {
    const idx = Number(ev.key) - 1;
    if (idx < subCount) return { kind: "subIndex", index: idx };
  }
  return null;
}

/** 소문항 번호를 0 ~ total-1 범위로 맞춘다. */
export function clampSubIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(total - 1, index));
}
