import { describe, expect, it } from "vitest";

import { latestById, latestByKey } from "../latest";
import {
  buildAnswerSignals,
  latestRoundsVerdict,
  legendKinds,
  rosterSignals,
  roundMismatchSentences,
  segmentAnswer,
  tallyAttempt,
  type AnswerSignalSource,
  type SentenceSignal,
} from "./signals-core";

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
    const s = buildAnswerSignals(base());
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
    const s = buildAnswerSignals(later);
    expect(s.verdict?.verdict).toBe("match");
    expect(s.sentences.some((x) => x.mismatch)).toBe(false);
  });

  it("공통 질문(인용 없음)의 안 맞음은 문장에 붙지 않는다", () => {
    const s = buildAnswerSignals(base({ followup: { quotedSentenceId: null, verdicts: [{ id: 1, verdict: "mismatch", reason: "x" }] } }));
    expect(s.verdict?.verdict).toBe("mismatch");
    expect(s.sentences.some((x) => x.mismatch)).toBe(false);
  });

  it("하이라이트를 아직 만들지 않은 칸: 기준·옮김은 비고 어긋남은 판정에서 나온다", () => {
    const s = buildAnswerSignals(base({ highlightsMade: false }));
    expect(s.highlights).toBe("not_made");
    expect(s.sentences.every((x) => x.rubric.length === 0 && x.copiedTurns.length === 0)).toBe(true);
    expect(s.sentences[1]).toMatchObject({ mismatch: true, firstLook: false });
  });

  it("확인 질문이 없거나 판정이 없으면 verdict는 null", () => {
    expect(buildAnswerSignals(base({ followup: null }))).toMatchObject({ verdict: null, hasFollowup: false });
    expect(buildAnswerSignals(base({ followup: { quotedSentenceId: 11, verdicts: [] } }))).toMatchObject({ verdict: null, hasFollowup: true });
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

describe("회차 응시 (시험 전체 3회)", () => {
  const rounds = [
    { round: 1, sentenceId: 11 },
    { round: 2, sentenceId: 11 }, // 같은 문장을 두 번 인용
    { round: 3, sentenceId: null }, // 공통 질문
  ];

  it("가장 최근 판정 줄을 쓰고, 어긋난 회차는 정렬한다. 판정 글이 네 값이 아니면 버린다", () => {
    expect(
      latestRoundsVerdict([
        { id: 1, verdict: "match", reason: "옛 판정", mismatch_rounds: [] },
        { id: 4, verdict: "partial", reason: "새 판정", mismatch_rounds: [3, 2] },
        { id: 9, verdict: "좋음", reason: "잘못된 줄", mismatch_rounds: [] },
      ]),
    ).toEqual({ verdict: "partial", reason: "새 판정", mismatchRounds: [2, 3] });
    expect(latestRoundsVerdict([])).toBeNull();
  });

  it("안 맞음 판정의 어긋난 회차가 인용한 문장만 물결 밑줄 대상이다 (일부 맞음·맞음·판정 없음이면 없다)", () => {
    expect([...roundMismatchSentences(rounds, { verdict: "mismatch", reason: "", mismatchRounds: [2, 3] })]).toEqual([11]);
    expect(roundMismatchSentences(rounds, { verdict: "partial", reason: "", mismatchRounds: [1, 2] }).size).toBe(0);
    expect(roundMismatchSentences(rounds, { verdict: "match", reason: "", mismatchRounds: [1] }).size).toBe(0);
    expect(roundMismatchSentences(rounds, null).size).toBe(0);
  });

  it("buildAnswerSignals: 회차 판정이 짚은 문장에 mismatch를 단다 (예전 칸 판정이 없어도)", () => {
    const signals = buildAnswerSignals({
      sentences: [
        { id: 11, position: 1, body: "가.", isHumanPart: true },
        { id: 12, position: 2, body: "나.", isHumanPart: false },
      ],
      highlights: [],
      highlightsMade: true,
      rubric: [],
      aiTurnIds: [],
      followup: null,
      mismatchSentenceIds: new Set([11]),
    });
    expect(signals.sentences.map((s) => s.mismatch)).toEqual([true, false]);
  });

  it("학생 목록: 회차 응시는 판정 하나(없으면 unjudged), 예전 응시는 개수만 (rounds null)", () => {
    const turns: { outcome: string; reported: boolean }[] = [];
    expect(rosterSignals({ followups: [], rounds: [{ id: 2, verdict: "mismatch" }, { id: 5, verdict: "partial" }], turns }).rounds).toBe("partial");
    expect(rosterSignals({ followups: [], rounds: [], turns }).rounds).toBe("unjudged");
    const legacy = rosterSignals({ followups: [{ verdicts: [{ id: 1, verdict: "match" }] }], turns });
    expect(legacy.rounds).toBeNull();
    expect(legacy.verdicts).toMatchObject({ match: 1 });
  });
});

describe("legendKinds", () => {
  const sentence = (over: Partial<SentenceSignal> = {}): SentenceSignal => ({
    position: 1,
    body: "문장.",
    rubric: [],
    rubricIndex: [],
    copiedTurns: [],
    mismatch: false,
    firstLook: false,
    humanPart: null,
    ...over,
  });

  it("칠한 종류만 고정 순서로, 칠한 것이 없으면 빈 배열", () => {
    expect(legendKinds([{ highlights: "made", sentences: [sentence({ rubricIndex: [0] })] }])).toEqual([]);
    expect(legendKinds([])).toEqual([]);
    expect(
      legendKinds([
        { highlights: "made", sentences: [sentence({ mismatch: true, copiedTurns: [1], firstLook: true, humanPart: true })] },
        { highlights: "made", sentences: [sentence({ copiedTurns: [2], humanPart: false })] },
      ]),
    ).toEqual(["copied_strong", "copied_light", "mismatch", "first_look"]);
  });

  it("사람의 몫을 아직 나누지 않은 옮김(null)은 옅게 (화면 칠하기와 같다)", () => {
    expect(legendKinds([{ highlights: "made", sentences: [sentence({ copiedTurns: [1] })] }])).toEqual(["copied_light"]);
  });

  it("하이라이트를 만들지 않은 칸은 보지 않는다", () => {
    expect(legendKinds([{ highlights: "not_made", sentences: [sentence({ mismatch: true })] }])).toEqual([]);
  });
});
