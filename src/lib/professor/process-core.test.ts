// 작성 과정·응시 요약: 창 벗어남 짝짓기, 연속 저장 묶기, 붙여넣은 글, 다른 학생·다른 칸의 줄이 섞이지 않기.
import { describe, expect, it } from "vitest";

import { awayMs, awaySpans, buildTimeline, insertedText, subSummary, type ProcessAwayEvent, type ProcessRevision } from "./process-core";

const T = (min: number, sec = 0) => new Date(Date.UTC(2026, 10, 25, 1, min, sec)).toISOString();
const ev = (id: number, kind: string, min: number, over: Partial<ProcessAwayEvent> = {}): ProcessAwayEvent => ({
  id,
  attemptId: 1,
  kind,
  stage: "in_progress",
  subquestionId: 10,
  round: null,
  createdAt: T(min),
  ...over,
});
const rev = (id: number, body: string, min: number, over: Partial<ProcessRevision> = {}): ProcessRevision => ({ id, answerId: 100, body, pasted: false, createdAt: T(min), ...over });

describe("창 벗어남 짝짓기", () => {
  it("나감·돌아옴을 차례로 짝짓고, 겹친 나감과 짝 없는 돌아옴은 버린다", () => {
    const spans = awaySpans([ev(1, "return", 1), ev(2, "leave", 2), ev(3, "leave", 3), ev(4, "return", 5), ev(5, "leave", 8)], 1);
    expect(spans).toEqual([
      { leftAt: T(2), returnedAt: T(5), stage: "in_progress", subquestionId: 10, round: null },
      { leftAt: T(8), returnedAt: null, stage: "in_progress", subquestionId: 10, round: null },
    ]);
    // 돌아오지 않은 것은 시간에 넣지 않는다
    expect(awayMs(spans)).toBe(3 * 60_000);
  });

  it("다른 응시의 줄은 쓰지 않는다", () => {
    expect(awaySpans([ev(1, "leave", 1, { attemptId: 2 }), ev(2, "return", 2, { attemptId: 2 })], 1)).toEqual([]);
  });
});

describe("붙여넣은 글", () => {
  it("같은 앞뒤를 떼고 가운데를 돌려준다", () => {
    expect(insertedText("앞 글. 뒤 글.", "앞 글. 붙인 글. 뒤 글.")).toBe("붙인 글. ");
    expect(insertedText("", "처음부터 붙임")).toBe("처음부터 붙임");
    expect(insertedText("같다", "같다")).toBe("");
  });
});

describe("작성 과정", () => {
  const base = { answerId: 100, subquestionId: 10, openedAt: T(0), lockedAt: T(20) };

  it("열림 → 연속 저장 묶음 → AI 질문 → 붙여넣기 → 창 벗어남 → 낸 시각", () => {
    const items = buildTimeline({
      ...base,
      revisions: [rev(1, "가", 3), rev(2, "가나다", 5), rev(3, "가나다라", 9), rev(4, "가나다라 붙인 AI 답.", 12, { pasted: true }), rev(5, "가나다라 붙인 AI 답. 마무리", 15)],
      turns: [{ answerId: 100, outcome: "refused", createdAt: T(10) }],
      away: awaySpans([ev(1, "leave", 13), ev(2, "return", 14)], 1),
    });
    expect(items).toEqual([
      { kind: "opened", at: T(0) },
      { kind: "write", from: T(3), to: T(9), delta: 4 },
      { kind: "ai", at: T(10), outcome: "refused" },
      { kind: "paste", at: T(12), preview: " 붙인 AI 답.", more: false },
      { kind: "away", from: T(13), to: T(14) },
      { kind: "write", from: T(15), to: T(15), delta: 4 },
      { kind: "submitted", at: T(20) },
    ]);
  });

  it("다른 칸·다른 소문항·확인 질문 중의 줄은 넣지 않는다", () => {
    const items = buildTimeline({
      ...base,
      revisions: [rev(1, "남의 글", 3, { answerId: 999 })],
      turns: [{ answerId: 999, outcome: "answered", createdAt: T(4) }],
      away: awaySpans([ev(1, "leave", 5, { subquestionId: 11 }), ev(2, "return", 6), ev(3, "leave", 7, { stage: "followup", subquestionId: null, round: 1 }), ev(4, "return", 8)], 1),
    });
    expect(items).toEqual([
      { kind: "opened", at: T(0) },
      { kind: "submitted", at: T(20) },
    ]);
  });

  it("붙인 글이 80자를 넘으면 앞 80자와 '더 있음'", () => {
    const long = "가".repeat(100);
    const [, paste] = buildTimeline({ ...base, lockedAt: null, revisions: [rev(1, long, 2, { pasted: true })], turns: [], away: [] });
    expect(paste).toEqual({ kind: "paste", at: T(2), preview: "가".repeat(80), more: true });
  });
});

describe("응시 요약 한 줄", () => {
  it("그 칸의 AI 질문·옮긴 문장(사람의 몫)·붙여넣기·창 벗어남만 센다", () => {
    expect(
      subSummary({
        answerId: 100,
        subquestionId: 10,
        turns: [
          { answerId: 100, outcome: "answered", createdAt: T(1) },
          { answerId: 100, outcome: "refused", createdAt: T(2) },
          { answerId: 100, outcome: "failed", createdAt: T(3) },
          { answerId: 999, outcome: "answered", createdAt: T(3) },
        ],
        revisions: [rev(1, "a", 1, { pasted: true }), rev(2, "b", 2), rev(3, "c", 3, { answerId: 999, pasted: true })],
        away: awaySpans([ev(1, "leave", 1), ev(2, "return", 2), ev(3, "leave", 3, { subquestionId: 11 })], 1),
        sentences: [
          { copiedTurns: [1], humanPart: true },
          { copiedTurns: [1], humanPart: false },
          { copiedTurns: [], humanPart: true },
        ],
      }),
    ).toEqual({ ai: { answered: 1, refused: 1, failed: 1 }, copied: 2, copiedHuman: 1, pastes: 1, away: 1 });
  });
});
