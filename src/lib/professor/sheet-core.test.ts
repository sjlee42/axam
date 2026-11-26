import { describe, expect, it } from "vitest";

import { buildSheetQuestions, firstUnscored, minutesSinceStart, needsScore, sheetNeighbors, sumPoints, type ScoreProgress, type SheetSource } from "./sheet-core";

const source: SheetSource = {
  questions: [
    {
      id: 2,
      position: 2,
      passage: "제시문 2",
      subquestions: [{ id: 21, position: 1, prompt: "2-1", charLimit: 300, rubric: [{ id: 3, position: 1, name: "c", description: "", points: 4 }] }],
    },
    {
      id: 1,
      position: 1,
      passage: "제시문 1",
      subquestions: [
        {
          id: 12,
          position: 2,
          prompt: "1-2",
          charLimit: 5,
          rubric: [
            { id: 2, position: 2, name: "b", description: "", points: 2.5 },
            { id: 1, position: 1, name: "a", description: "", points: 3 },
          ],
        },
        { id: 11, position: 1, prompt: "1-1", charLimit: 400, rubric: [] },
      ],
    },
  ],
  answers: new Map([
    [12, { answerId: 102, body: "여섯 글자다", lockedAt: "2026-11-25T01:02:03Z", scores: [{ id: 9, points: 5, memo: "다시 봄", createdAt: "t2" }, { id: 8, points: 4, memo: null, createdAt: "t1" }] }], // 읽은 순서가 섞여도 번호순으로
    [11, { answerId: 101, body: "", lockedAt: null, scores: [] }],
  ]),
};

describe("buildSheetQuestions", () => {
  const questions = buildSheetQuestions(source);

  it("문항·소문항·채점 기준을 순서대로", () => {
    expect(questions.map((q) => q.position)).toEqual([1, 2]);
    expect(questions[0].subquestions.map((s) => s.subquestionId)).toEqual([11, 12]);
    expect(questions[0].subquestions[1].rubric.map((r) => r.name)).toEqual(["a", "b"]);
  });

  it("배점 합, 분량 초과 표시", () => {
    const s = questions[0].subquestions[1];
    expect(s.maxPoints).toBe(5.5);
    expect(s.overLimit).toBe(true);
    expect(questions[0].subquestions[0].overLimit).toBe(false);
  });

  it("지금 점수는 가장 최근 줄, 앞 줄은 이력", () => {
    const s = questions[0].subquestions[1];
    expect(s.answer).toEqual({
      answerId: 102,
      body: "여섯 글자다",
      lockedAt: "2026-11-25T01:02:03Z", // 순서대로 풀기에서 낸 시각을 그대로 넘긴다
      current: { id: 9, points: 5, memo: "다시 봄", createdAt: "t2" },
      history: [{ id: 8, points: 4, memo: null, createdAt: "t1" }],
    });
    expect(questions[0].subquestions[0].answer?.current).toBeNull();
  });

  it("답안 칸이 없는 소문항(입장만 하고 시작 안 함)은 answer가 null", () => {
    expect(questions[1].subquestions[0].answer).toBeNull();
  });
});

describe("sumPoints", () => {
  it("소수 배점의 합을 한 자리로 맞춘다 (0.7 + 0.1 = 0.8, 만점 0.8을 넣을 수 있어야 한다)", () => {
    expect(sumPoints([0.7, 0.1])).toBe(0.8);
    expect(sumPoints([0.3, 0.6])).toBe(0.9);
    expect(sumPoints([])).toBe(0);
  });
});

describe("minutesSinceStart", () => {
  const start = "2026-11-25T06:00:00Z";
  it("시작부터 지난 분을 내림으로", () => {
    expect(minutesSinceStart(start, "2026-11-25T06:21:59Z")).toBe(21);
    expect(minutesSinceStart(start, "2026-11-25T06:00:30Z")).toBe(0);
  });
  it("시작보다 이른 시각은 0, 시작 시각이 없거나 읽을 수 없으면 null", () => {
    expect(minutesSinceStart(start, "2026-11-25T05:59:00Z")).toBe(0);
    expect(minutesSinceStart(null, "2026-11-25T06:10:00Z")).toBeNull();
    expect(minutesSinceStart(start, "없음")).toBeNull();
  });
});

describe("미채점 응시와 답안지 사이 이동", () => {
  const row = (attemptId: number, over: Partial<ScoreProgress> = {}): ScoreProgress => ({ attemptId, status: "completed", answers: 2, scored: 0, ...over });
  // 가명 순: 1(다 채점) 2(미채점) 3(응시 중) 4(미채점) 5(답안 칸 없음) 6(일부만 채점)
  const rows = [row(1, { scored: 2 }), row(2), row(3, { status: "in_progress" }), row(4), row(5, { answers: 0 }), row(6, { scored: 1 })];

  it("needsScore: 완료이고 점수 받은 칸이 답안 칸보다 적을 때만", () => {
    expect(rows.map(needsScore)).toEqual([false, true, false, true, false, true]);
    expect(needsScore({ status: "translation_check", answers: 2, scored: 0 })).toBe(false);
  });

  it("firstUnscored: 목록 순으로 처음 만나는 미채점, 없으면 null", () => {
    expect(firstUnscored(rows)).toBe(2);
    expect(firstUnscored([row(1, { scored: 2 }), row(3, { status: "issued" })])).toBeNull();
    expect(firstUnscored([])).toBeNull();
  });

  it("앞뒤·자리는 가명 순 그대로 (처음·끝은 null)", () => {
    expect(sheetNeighbors(rows, 3)).toMatchObject({ prev: 2, next: 4, index: 3, total: 6 });
    expect(sheetNeighbors(rows, 1)).toMatchObject({ prev: null, next: 2, index: 1 });
    expect(sheetNeighbors(rows, 6)).toMatchObject({ prev: 5, next: null, index: 6 });
  });

  it("다음 미채점은 지금 학생 뒤에서 찾고, 응시 중·다 채점함·답안 칸 없는 응시는 건너뛴다", () => {
    expect(sheetNeighbors(rows, 2).nextUnscored).toBe(4);
    expect(sheetNeighbors(rows, 4).nextUnscored).toBe(6);
    expect(sheetNeighbors(rows, 3).nextUnscored).toBe(4);
  });

  it("끝까지 없으면 처음부터 다시 찾고, 지금 학생은 뺀다", () => {
    expect(sheetNeighbors(rows, 6).nextUnscored).toBe(2);
    expect(sheetNeighbors([row(1), row(2, { scored: 2 })], 1).nextUnscored).toBeNull();
  });

  it("남은 미채점이 없으면 null, 미채점 수는 지금 학생도 센다", () => {
    const done = [row(1, { scored: 2 }), row(2, { scored: 2 })];
    expect(sheetNeighbors(done, 1)).toMatchObject({ nextUnscored: null, unscoredLeft: 0 });
    expect(sheetNeighbors(rows, 2).unscoredLeft).toBe(3);
    expect(sheetNeighbors(rows, 1).unscoredLeft).toBe(3);
    expect(sheetNeighbors([row(1)], 1)).toMatchObject({ prev: null, next: null, index: 1, total: 1, nextUnscored: null, unscoredLeft: 1 });
  });

  it("지금 학생이 목록에 없으면 자리 0, 앞뒤 없음, 다음 미채점은 처음부터", () => {
    expect(sheetNeighbors(rows, 99)).toEqual({ prev: null, next: null, index: 0, total: 6, nextUnscored: 2, unscoredLeft: 3 });
  });
});
