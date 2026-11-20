import { describe, expect, it } from "vitest";

import { latestById, latestByKey } from "../latest";
import { buildAnswerSignals, rosterSignals, segmentAnswer, tallyAttempt, type AnswerSignalSource } from "./signals-core";

const base = (over: Partial<AnswerSignalSource> = {}): AnswerSignalSource => ({
  sentences: [
    { id: 11, position: 2, body: "둘째 문장.", isHumanPart: true },
    { id: 10, position: 1, body: "첫 문장.", isHumanPart: false },
  ],
  highlights: [
    { sentenceId: 10, rubricItemId: 101, aiTurnId: null },
    { sentenceId: 10, rubricItemId: null, aiTurnId: 501 },
    { sentenceId: 11, rubricItemId: 102, aiTurnId: null },
    { sentenceId: 11, rubricItemId: 101, aiTurnId: null },
    { sentenceId: 11, rubricItemId: null, aiTurnId: 502 },
  ],
  highlightsMade: true,
  rubric: [
    { id: 102, position: 2, name: "기준 B", description: "b", relatedPages: [] },
    { id: 101, position: 1, name: "기준 A", description: "a", relatedPages: [{ material_id: 1, page: 3 }] },
  ],
  aiTurnIds: [500, 501, 502],
  followup: { quotedSentenceId: 11, verdicts: [{ id: 2, verdict: "mismatch", reason: "어긋남" }] },
  ...over,
});

describe("latestById", () => {
  it("id가 가장 큰 줄을 고른다 (순서와 상관없이)", () => {
    expect(latestById([{ id: 3 }, { id: 9 }, { id: 5 }])?.id).toBe(9);
    expect(latestById([])).toBeUndefined();
    const m = latestByKey([{ id: 1, k: "a" }, { id: 4, k: "b" }, { id: 2, k: "a" }], (r) => r.k);
    expect(m.get("a")?.id).toBe(2);
    expect(m.get("b")?.id).toBe(4);
  });
});

describe("buildAnswerSignals", () => {
  it("문장 순서대로 기준 항목·AI 대화 번호·어긋남·가장 먼저 볼 문장을 낸다", () => {
    const s = buildAnswerSignals(base(), true);
    expect(s.highlights).toBe("made");
    expect(s.verdict).toEqual({ verdict: "mismatch", reason: "어긋남" });
    expect(s.sentences.map((x) => x.position)).toEqual([1, 2]);
    expect(s.sentences[0]).toMatchObject({ rubric: [{ name: "기준 A" }], copiedTurns: [2], mismatch: false, firstLook: false, humanPart: false });
    expect(s.sentences[0].rubric[0].relatedPages).toEqual([{ material_id: 1, page: 3 }]);
    expect(s.sentences[1]).toMatchObject({ copiedTurns: [3], mismatch: true, firstLook: true, humanPart: true });
    expect(s.sentences[1].rubric.map((r) => r.name)).toEqual(["기준 A", "기준 B"]);
  });

  it("어긋남은 가장 최근 판정으로만 정한다", () => {
    const later = base({
      followup: {
        quotedSentenceId: 11,
        verdicts: [
          { id: 7, verdict: "match", reason: "다시 판정" },
          { id: 2, verdict: "mismatch", reason: "처음" },
        ],
      },
    });
    const s = buildAnswerSignals(later, null);
    expect(s.verdict?.verdict).toBe("match");
    expect(s.sentences.some((x) => x.mismatch)).toBe(false);
  });

  it("공통 질문(인용 없음)의 안 맞음은 문장에 붙지 않는다", () => {
    const s = buildAnswerSignals(base({ followup: { quotedSentenceId: null, verdicts: [{ id: 1, verdict: "mismatch", reason: "x" }] } }), true);
    expect(s.verdict?.verdict).toBe("mismatch");
    expect(s.sentences.some((x) => x.mismatch)).toBe(false);
  });

  it("하이라이트를 아직 만들지 않은 칸: 기준·옮김은 비고 어긋남은 판정에서 나온다", () => {
    const s = buildAnswerSignals(base({ highlightsMade: false }), true);
    expect(s.highlights).toBe("not_made");
    expect(s.sentences.every((x) => x.rubric.length === 0 && x.copiedTurns.length === 0)).toBe(true);
    expect(s.sentences[1]).toMatchObject({ mismatch: true, firstLook: false });
  });

  it("끈 쪽(highlights_on = false)은 하이라이트 3종을 모두 숨기고 판정은 둔다", () => {
    const s = buildAnswerSignals(base(), false);
    expect(s.highlights).toBe("hidden");
    expect(s.sentences.every((x) => x.rubric.length === 0 && x.copiedTurns.length === 0 && !x.mismatch && !x.firstLook)).toBe(true);
    expect(s.verdict?.verdict).toBe("mismatch");
  });

  it("확인 질문이 없거나 판정이 없으면 verdict는 null", () => {
    expect(buildAnswerSignals(base({ followup: null }), true)).toMatchObject({ verdict: null, hasFollowup: false });
    expect(buildAnswerSignals(base({ followup: { quotedSentenceId: 11, verdicts: [] } }), true)).toMatchObject({ verdict: null, hasFollowup: true });
  });
});

describe("tallyAttempt · rosterSignals", () => {
  it("질문마다 가장 최근 판정만 세고, 판정이 없는 질문은 따로 센다", () => {
    const t = tallyAttempt([
      { verdicts: [{ id: 1, verdict: "mismatch" }, { id: 5, verdict: "partial" }] },
      { verdicts: [{ id: 2, verdict: "no_answer" }] },
      { verdicts: [] },
    ]);
    expect(t).toEqual({ match: 0, partial: 1, mismatch: 0, no_answer: 1, unjudged: 1 });
  });

  it("거절된 질문과 신고를 센다", () => {
    const r = rosterSignals({
      followups: [],
      turns: [
        { outcome: "refused", reported: true },
        { outcome: "refused", reported: false },
        { outcome: "answered", reported: false },
      ],
    });
    expect(r).toMatchObject({ refused: 2, reported: 1 });
  });
});

describe("segmentAnswer", () => {
  it("문장 사이 줄바꿈을 살려 원문 그대로 잇는다", () => {
    const body = "1. 첫 문장. 둘째 문장?\n\n셋째 문장\n";
    const parts = segmentAnswer(body, [
      { position: 1, body: "1. 첫 문장." },
      { position: 3, body: "셋째 문장" },
      { position: 2, body: "둘째 문장?" },
    ]);
    expect(parts?.map((p) => p.text).join("")).toBe(body);
    expect(parts?.filter((p) => p.position !== null).map((p) => p.position)).toEqual([1, 2, 3]);
  });

  it("문장이 원문과 맞지 않으면 null", () => {
    expect(segmentAnswer("가. 나.", [{ position: 1, body: "다." }])).toBeNull();
    expect(segmentAnswer("가. 남은 글", [{ position: 1, body: "가." }])).toBeNull();
  });
});
