import { describe, expect, it } from "vitest";

import { translateAttemptCore, type AnswerSentences, type AttemptTranslationDeps, type AttemptTranslationRepo } from "./attempt-core";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { BackInput, CheckInput, SentencesInput } from "../exam-ai/translate-answer";
import type { GlossaryTerm } from "../exam-ai/translate-shared";

const p = (version: string): ExamAiPrompt => ({ version, text: "x", effort: "low", maxTokens: 100 });
const prompts = { answer: p("a"), back: p("b"), check: p("c") };

const sentence = (id: number, position: number, isFollowup = false, ko: string | null = null) => ({ id, isFollowup, position, body: `S${id}`, ko });

// 답안 칸 둘: 칸 1은 답안 두 문장 + 확인 답변 한 문장, 칸 2는 답안 한 문장
const answers = (): AnswerSentences[] => [
  { answerId: 1, passage: "제시문", subquestionPrompt: "질문 1", sentences: [sentence(11, 1), sentence(12, 2), sentence(13, 1, true)] },
  { answerId: 2, passage: "제시문", subquestionPrompt: "질문 2", sentences: [sentence(21, 1)] },
];

const fakeRepo = (opts: { language?: "ko" | "en" | "zh" | null; answers?: AnswerSentences[]; glossary?: GlossaryTerm[] } = {}) => {
  const translations: { sentenceId: number; body: string }[] = [];
  const checks: { sentenceId: number; backTranslation: string }[] = [];
  const terms: { answerId: number; isFollowup: boolean; source: string; ko: string }[] = [];
  const repo: AttemptTranslationRepo = {
    load: async (attemptId) =>
      attemptId === 7
        ? {
            examId: 3,
            language: opts.language === undefined ? "en" : opts.language,
            glossary: opts.glossary ?? [],
            answers: opts.answers ?? answers(),
          }
        : null,
    insertTranslations: async (rows) => {
      translations.push(...rows);
    },
    insertTerms: async (rows) => {
      terms.push(...rows);
    },
    insertChecks: async (rows) => {
      checks.push(...rows);
    },
  };
  return { repo, translations, checks, terms };
};

/** 번역은 "KO <원문>", 역번역은 "BACK <한국어>". changedBodies에 든 원문은 뜻이 달라졌다고 판정. */
const fakeDeps = (o: { failTranslate?: number; changedBodies?: string[]; failBack?: boolean } = {}) => {
  const calls = { translate: [] as SentencesInput[], back: [] as BackInput[], check: [] as CheckInput[] };
  let translateFails = o.failTranslate ?? 0;
  const deps: AttemptTranslationDeps = {
    prompts,
    translate: async (input) => {
      calls.translate.push(input);
      if (translateFails > 0) {
        translateFails--;
        return { outcome: "failed", failure: "timeout" };
      }
      // 대응표 줄 수만큼 짝을 돌려준다 (짝이 칸마다 남는지 보려고)
      return {
        outcome: "translated",
        sentences: input.sentences.map((s) => ({ position: s.position, ko: `KO ${s.body}` })),
        terms: input.glossary.map((g) => ({ source: `${g.en} in ${input.sentences[0].body}`, ko: g.ko })),
      };
    },
    back: async (input) => {
      calls.back.push(input);
      if (o.failBack) return { outcome: "failed", failure: "overloaded" };
      return { outcome: "translated", sentences: input.sentences.map((s) => ({ position: s.position, text: `BACK ${s.ko}` })) };
    },
    check: async (input) => {
      calls.check.push(input);
      return { outcome: "checked", rows: input.rows.map((r) => ({ position: r.position, changed: (o.changedBodies ?? []).includes(r.original), reason: "" })) };
    },
  };
  return { deps, calls };
};

describe("translateAttemptCore", () => {
  it("없는 응시, 한국어·언어 미선택 응시", async () => {
    const { deps, calls } = fakeDeps();
    expect(await translateAttemptCore(8, fakeRepo().repo, deps, { check: true })).toEqual({ ok: false, reason: "not_found" });
    expect(await translateAttemptCore(7, fakeRepo({ language: "ko" }).repo, deps, { check: true })).toEqual({ ok: true, skipped: true });
    expect(await translateAttemptCore(7, fakeRepo({ language: null }).repo, deps, { check: true })).toEqual({ ok: true, skipped: true });
    expect(calls.translate).toHaveLength(0);
  });

  it("답안과 확인 답변을 칸마다 따로 옮긴다 (문맥·빈 대응표, 번호 순서)", async () => {
    const { repo, translations } = fakeRepo();
    const { deps, calls } = fakeDeps();
    expect(await translateAttemptCore(7, repo, deps, { check: false })).toEqual({ ok: true, skipped: false, translated: 4, failed: 0, changed: null });
    expect(calls.translate).toHaveLength(3);
    expect(calls.translate.map((c) => c.sentences.map((s) => s.body))).toEqual(expect.arrayContaining([["S11", "S12"], ["S13"], ["S21"]]));
    expect(calls.translate.every((c) => c.glossary.length === 0 && c.context?.passage === "제시문" && c.language === "en")).toBe(true);
    expect(translations).toContainEqual({ sentenceId: 12, body: "KO S12" });
    expect(calls.back).toHaveLength(0);
  });

  it("이미 번역된 칸은 부르지 않고, 일부만 있으면 칸 전체를 넘기되 빠진 문장만 넣는다", async () => {
    const a = answers();
    a[0].sentences = [sentence(11, 1, false, "있음"), sentence(12, 2), sentence(13, 1, true, "있음")];
    a[1].sentences = [sentence(21, 1, false, "있음")];
    const { repo, translations } = fakeRepo({ answers: a });
    const { deps, calls } = fakeDeps();
    expect(await translateAttemptCore(7, repo, deps, { check: false })).toMatchObject({ translated: 1, failed: 0 });
    expect(calls.translate).toHaveLength(1);
    expect(calls.translate[0].sentences.map((s) => s.position)).toEqual([1, 2]);
    expect(translations).toEqual([{ sentenceId: 12, body: "KO S12" }]);
  });

  it("실패는 한 번 더 부르고, 그래도 실패한 칸은 세기만 한다", async () => {
    const once = fakeDeps({ failTranslate: 1 });
    expect(await translateAttemptCore(7, fakeRepo().repo, once.deps, { check: false })).toMatchObject({ translated: 4, failed: 0 });
    expect(once.calls.translate).toHaveLength(4);

    const many = fakeDeps({ failTranslate: 100 });
    const r = fakeRepo();
    expect(await translateAttemptCore(7, r.repo, many.deps, { check: true })).toEqual({ ok: true, skipped: false, translated: 0, failed: 3, changed: 0 });
    expect(r.translations).toHaveLength(0);
    expect(many.calls.back).toHaveLength(0);
  });

  it("확인: 뜻이 달라진 문장만 역번역과 함께 넣는다 (역번역은 원문을 보지 않는다)", async () => {
    const { repo, checks } = fakeRepo();
    const { deps, calls } = fakeDeps({ changedBodies: ["S12", "S13"] });
    expect(await translateAttemptCore(7, repo, deps, { check: true })).toEqual({ ok: true, skipped: false, translated: 4, failed: 0, changed: 2 });
    expect(checks.sort((x, y) => x.sentenceId - y.sentenceId)).toEqual([
      { sentenceId: 12, backTranslation: "BACK KO S12" },
      { sentenceId: 13, backTranslation: "BACK KO S13" },
    ]);
    expect(calls.back.every((b) => JSON.stringify(b).includes("KO S") && !JSON.stringify(b).includes('"S1'))).toBe(true);
    const row = calls.check.flatMap((c) => c.rows).find((x) => x.original === "S12");
    expect(row).toEqual({ position: 2, original: "S12", ko: "KO S12", back: "BACK KO S12" });
  });

  it("확인 줄이 이미 있는 칸만 건너뛰고, 줄이 없는 칸(앞서 실패한 칸)은 다시 견준다", async () => {
    // 앞선 실행: 칸 1 답안은 번역·확인 성공(12에 줄), 칸 1 확인 답변은 번역만 됨, 칸 2 답안은 번역 실패
    const a = answers();
    a[0].sentences = [sentence(11, 1, false, "KO S11"), { ...sentence(12, 2, false, "KO S12"), checked: true }, sentence(13, 1, true, "KO S13")];
    const { repo, translations, checks } = fakeRepo({ answers: a });
    const { deps, calls } = fakeDeps({ changedBodies: ["S11", "S13", "S21"] });
    expect(await translateAttemptCore(7, repo, deps, { check: true })).toEqual({ ok: true, skipped: false, translated: 1, failed: 0, changed: 2 });
    expect(calls.translate.map((c) => c.sentences.map((s) => s.body))).toEqual([["S21"]]);
    expect(calls.back.map((c) => c.sentences.map((s) => s.ko)).sort()).toEqual([["KO S13"], ["KO S21"]]);
    expect(translations).toEqual([{ sentenceId: 21, body: "KO S21" }]);
    expect(checks.map((c) => c.sentenceId).sort()).toEqual([13, 21]);
  });

  it("역번역이 실패한 칸은 확인 줄 없이 세기만 한다", async () => {
    const { repo, checks } = fakeRepo();
    const { deps } = fakeDeps({ failBack: true, changedBodies: ["S11"] });
    expect(await translateAttemptCore(7, repo, deps, { check: true })).toEqual({ ok: true, skipped: false, translated: 4, failed: 3, changed: 0 });
    expect(checks).toHaveLength(0);
  });
});

describe("translateAttemptCore 개념어 대응표", () => {
  const glossary: GlossaryTerm[] = [{ ko: "수단성", en: "instrumentality", zh: "工具性" }];
  it("시험의 대응표를 번역·역번역에 넘기고, 칸마다 돌아온 짝을 답안/확인 답변으로 남긴다", async () => {
    const { repo, terms } = fakeRepo({ glossary });
    const { deps, calls } = fakeDeps();
    await translateAttemptCore(7, repo, deps, { check: true });
    expect(calls.translate.every((c) => c.glossary === glossary)).toBe(true);
    expect(calls.back.every((c) => c.glossary === glossary)).toBe(true);
    expect(terms).toEqual(
      expect.arrayContaining([
        { answerId: 1, isFollowup: false, source: "instrumentality in S11", ko: "수단성" },
        { answerId: 1, isFollowup: true, source: "instrumentality in S13", ko: "수단성" },
        { answerId: 2, isFollowup: false, source: "instrumentality in S21", ko: "수단성" },
      ]),
    );
    expect(terms).toHaveLength(3);
  });
  it("번역이 실패한 칸은 짝도 남기지 않는다", async () => {
    const { repo, terms } = fakeRepo({ glossary, answers: [answers()[1]] });
    const { deps } = fakeDeps({ failTranslate: 2 });
    await translateAttemptCore(7, repo, deps, { check: false });
    expect(terms).toEqual([]);
  });
});
