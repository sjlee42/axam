import { describe, expect, it } from "vitest";

import { clampSubIndex, sheetShortcut, type ShortcutKeyEvent } from "./sheet-nav-core";

const key = (k: string, extra: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  inInput: false,
  ...extra,
});

describe("sheetShortcut", () => {
  it("J/K와 위아래 화살표로 소문항을 이동한다", () => {
    expect(sheetShortcut(key("j"), 4)).toEqual({ kind: "sub", delta: 1 });
    expect(sheetShortcut(key("J"), 4)).toEqual({ kind: "sub", delta: 1 });
    expect(sheetShortcut(key("ArrowDown"), 4)).toEqual({ kind: "sub", delta: 1 });
    expect(sheetShortcut(key("k"), 4)).toEqual({ kind: "sub", delta: -1 });
    expect(sheetShortcut(key("ArrowUp"), 4)).toEqual({ kind: "sub", delta: -1 });
  });

  it("소문항이 1개뿐이면 소문항 이동·숫자 키를 무시한다", () => {
    expect(sheetShortcut(key("j"), 1)).toBeNull();
    expect(sheetShortcut(key("1"), 1)).toBeNull();
  });

  it("숫자 키 1~9로 해당 소문항으로 바로 이동한다", () => {
    expect(sheetShortcut(key("1"), 4)).toEqual({ kind: "subIndex", index: 0 });
    expect(sheetShortcut(key("4"), 4)).toEqual({ kind: "subIndex", index: 3 });
    expect(sheetShortcut(key("5"), 4)).toBeNull();
  });

  it("[ / ] 로 이전·다음 학생으로 이동한다", () => {
    expect(sheetShortcut(key("["), 4)).toEqual({ kind: "student", delta: -1 });
    expect(sheetShortcut(key("]"), 4)).toEqual({ kind: "student", delta: 1 });
  });

  it("Ctrl+Enter·⌘+Enter는 입력 칸 안에서도 저장하고 다음 미채점 학생을 실행한다", () => {
    expect(sheetShortcut(key("Enter", { ctrlKey: true, inInput: true }), 4)).toEqual({ kind: "saveNext" });
    expect(sheetShortcut(key("Enter", { metaKey: true, inInput: false }), 4)).toEqual({ kind: "saveNext" });
    expect(sheetShortcut(key("Enter", { ctrlKey: true, altKey: true }), 4)).toBeNull();
  });

  it("입력 칸 안에서는 일반 단축키를 무시한다", () => {
    expect(sheetShortcut(key("j", { inInput: true }), 4)).toBeNull();
    expect(sheetShortcut(key("[", { inInput: true }), 4)).toBeNull();
    expect(sheetShortcut(key("1", { inInput: true }), 4)).toBeNull();
  });

  it("보조 키(Ctrl/Meta/Alt)가 눌린 일반 키는 무시한다", () => {
    expect(sheetShortcut(key("j", { ctrlKey: true }), 4)).toBeNull();
    expect(sheetShortcut(key("]", { metaKey: true }), 4)).toBeNull();
    expect(sheetShortcut(key("k", { altKey: true }), 4)).toBeNull();
  });
});

describe("clampSubIndex", () => {
  it("범위를 벗어나면 0 또는 마지막 소문항으로 맞춘다", () => {
    expect(clampSubIndex(-2, 4)).toBe(0);
    expect(clampSubIndex(2, 4)).toBe(2);
    expect(clampSubIndex(9, 4)).toBe(3);
    expect(clampSubIndex(1, 0)).toBe(0);
  });
});
