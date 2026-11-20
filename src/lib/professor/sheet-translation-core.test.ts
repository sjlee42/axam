import { describe, expect, it } from "vitest";

import type { AttemptTranslationRepo, AttemptTranslationResult } from "../attempt-translation-core";
import type { SentencesInput, SentencesResult } from "../exam-ai/translate";
import { retranslateSentenceCore, translateSheetCore, type RetranslateRepo, type SheetTranslationRepo } from "./sheet-translation-core";

function setup(status: Awaited<ReturnType<SheetTranslationRepo["findAttemptStatus"]>>, result: AttemptTranslationResult) {
  const asked: string[] = [];
  const translated: number[] = [];
  const repo: SheetTranslationRepo = {
    findAttemptStatus: async (examId, attemptId) => {
      asked.push(`${examId}:${attemptId}`);
      return status;
    },
  };
  const translate = async (attemptId: number) => {
    translated.push(attemptId);
    return result;
  };
  return { repo, translate, asked, translated };
}

const done: AttemptTranslationResult = { ok: true, skipped: false, translated: 4, failed: 1, changed: null };

describe("translateSheetCore", () => {
  it("보이는 완료 응시만 옮기고, 넣은 수와 실패한 칸 수를 돌려준다", async () => {
    const t = setup("completed", done);
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, t.repo, t.translate)).toEqual({ ok: true, translated: 4, failed: 1 });
    expect(t.asked).toEqual(["3:7"]);
    expect(t.translated).toEqual([7]);
  });

  it("번호가 틀리거나 보이지 않으면 not_found, 끝나지 않은 응시는 not_completed (둘 다 옮기지 않는다)", async () => {
    for (const input of [{ examId: "3", attemptId: 7 }, { examId: 3, attemptId: 1.5 }, { examId: 3, attemptId: 0 }]) {
      const t = setup("completed", done);
      expect(await translateSheetCore(input, t.repo, t.translate)).toEqual({ ok: false, reason: "not_found" });
      expect(t.asked).toEqual([]);
    }
    const hidden = setup(null, done);
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, hidden.repo, hidden.translate)).toEqual({ ok: false, reason: "not_found" });
    const writing = setup("followup", done);
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, writing.repo, writing.translate)).toEqual({ ok: false, reason: "not_completed" });
    expect([...hidden.translated, ...writing.translated]).toEqual([]);
  });

  it("한국어 응시는 0건", async () => {
    const t = setup("completed", { ok: true, skipped: true });
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, t.repo, t.translate)).toEqual({ ok: true, translated: 0, failed: 0 });
  });
});

describe("retranslateSentenceCore", () => {
  type Loaded = Awaited<ReturnType<AttemptTranslationRepo["load"]>>;
  const loaded: Loaded = {
    examId: 3,
    language: "en",
    glossary: [{ ko: "수단성", en: "instrumentality", zh: null }],
    checksExist: false,
    answers: [
      {
        answerId: 20,
        passage: "제시문",
        subquestionPrompt: "발문",
        sentences: [
          { id: 102, isFollowup: false, position: 2, body: "B.", ko: "나." },
          { id: 101, isFollowup: false, position: 1, body: "A.", ko: "가." },
          { id: 103, isFollowup: true, position: 1, body: "F.", ko: "다." },
        ],
      },
    ],
  };

  function setup(opts: { status?: "completed" | "followup" | null; data?: Loaded; translations?: string[]; result?: SentencesResult } = {}) {
    const inserted: { sentenceId: number; body: string }[][] = [];
    const calls: SentencesInput[] = [];
    const repo: RetranslateRepo = {
      findAttemptStatus: async () => (opts.status === undefined ? "completed" : opts.status),
      load: async () => (opts.data === undefined ? loaded : opts.data),
      translationsOf: async () => opts.translations ?? ["나."],
      insertTranslations: async (rows) => {
        inserted.push(rows);
      },
    };
    const deps = {
      prompt: { version: "v", text: "t", effort: "low" as const, maxTokens: 100 },
      translate: async (input: SentencesInput) => {
        calls.push(input);
        return opts.result ?? { outcome: "translated" as const, sentences: [{ position: 2, ko: "나2." }], terms: [{ source: "x", ko: "y" }] };
      },
    };
    return { repo, deps, inserted, calls };
  }

  it("같은 칸의 문장 전부와 그 번호·앞 번역을 넘기고, 새 번역 한 줄만 더 쌓는다", async () => {
    const t = setup();
    expect(await retranslateSentenceCore({ examId: 3, attemptId: 7, sentenceId: 102 }, t.repo, t.deps)).toEqual({ ok: true });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0].sentences).toEqual([
      { position: 1, body: "A." },
      { position: 2, body: "B." },
    ]);
    expect(t.calls[0].retranslate).toEqual({ positions: [2], previous: [{ position: 2, ko: "나." }] });
    expect(t.calls[0].language).toBe("en");
    expect(t.inserted).toEqual([[{ sentenceId: 102, body: "나2." }]]);
  });

  it("확인 답변 문장은 확인 답변 문장끼리 넘긴다", async () => {
    const t = setup({ result: { outcome: "translated", sentences: [{ position: 1, ko: "다2." }], terms: [] } });
    expect(await retranslateSentenceCore({ examId: 3, attemptId: 7, sentenceId: 103 }, t.repo, t.deps)).toEqual({ ok: true });
    expect(t.calls[0].sentences).toEqual([{ position: 1, body: "F." }]);
    expect(t.inserted).toEqual([[{ sentenceId: 103, body: "다2." }]]);
  });

  it("번역이 없으면 no_translation, 이미 다시 옮겼으면 already (둘 다 부르지 않는다)", async () => {
    const none = setup({ translations: [] });
    expect(await retranslateSentenceCore({ examId: 3, attemptId: 7, sentenceId: 102 }, none.repo, none.deps)).toEqual({ ok: false, reason: "no_translation" });
    const twice = setup({ translations: ["나.", "나2."] });
    expect(await retranslateSentenceCore({ examId: 3, attemptId: 7, sentenceId: 102 }, twice.repo, twice.deps)).toEqual({ ok: false, reason: "already" });
    expect([...none.calls, ...twice.calls]).toEqual([]);
  });

  it("보이지 않는 응시·다른 응시의 문장·한국어 응시는 not_found, 끝나지 않은 응시는 not_completed", async () => {
    const cases: [Parameters<typeof setup>[0], unknown, string][] = [
      [{}, 999, "not_found"],
      [{}, "102", "not_found"],
      [{ status: null }, 102, "not_found"],
      [{ data: null }, 102, "not_found"],
      [{ data: { ...loaded, language: "ko" } }, 102, "not_found"],
      [{ status: "followup" }, 102, "not_completed"],
    ];
    for (const [opts, sentenceId, reason] of cases) {
      const t = setup(opts);
      expect(await retranslateSentenceCore({ examId: 3, attemptId: 7, sentenceId }, t.repo, t.deps)).toEqual({ ok: false, reason });
      expect(t.calls).toEqual([]);
    }
  });

  it("AI가 실패하면 failed, 아무것도 넣지 않는다", async () => {
    const t = setup({ result: { outcome: "failed", failure: "timeout" } });
    expect(await retranslateSentenceCore({ examId: 3, attemptId: 7, sentenceId: 102 }, t.repo, t.deps)).toEqual({ ok: false, reason: "failed" });
    expect(t.inserted).toEqual([]);
  });
});
