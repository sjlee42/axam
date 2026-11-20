import { describe, expect, it } from "vitest";

import type { ContentInput, ContentResult } from "../exam-ai/translate";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { Rulebook, SetupDoc } from "./setup-core";
import { contentItems, missingTranslationCounts, neededSlots, rowKey, rowsFromTranslation, translateExamContentCore, type ContentRepo, type ContentRow } from "./translation-core";

const rules: Rulebook = {
  A: { allowed: [], forbidden: ["전부"], followup_kinds: ["reason"] },
  B: { allowed: ["개념"], forbidden: ["적용", "평가"], followup_kinds: ["reason", "condition_change"] },
  C: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
  D: { allowed: [], forbidden: [], followup_kinds: ["reason"] },
};

// 문항 하나, 소문항 둘(둘 다 B), 공통 질문 하나씩
const doc: SetupDoc = {
  title: "t",
  durationMinutes: 60,
  questions: [
    {
      id: 1,
      passage: "제시문",
      subquestions: [
        { id: 2, prompt: "질문 1", charLimit: 400, bundle: "B", aiQuestionLimit: 10, rubric: [], commonFollowups: [{ id: 4, kind: "reason", body: "왜?" }] },
        { id: 3, prompt: "질문 2", charLimit: 400, bundle: "B", aiQuestionLimit: 10, rubric: [], commonFollowups: [{ id: 5, kind: "reason", body: "어째서?" }] },
      ],
    },
  ],
};

const prompt: ExamAiPrompt = { version: "tr-test", text: "x", effort: "low", maxTokens: 100 };

/** 넘긴 항목을 "[언어] 원문"으로 옮기는 가짜 번역. */
const fakeTranslate = (fail: string[] = []) => {
  const calls: ContentInput[] = [];
  const translate = async (input: ContentInput): Promise<ContentResult> => {
    calls.push(input);
    if (fail.includes(input.language)) return { outcome: "failed", failure: "timeout" };
    return { outcome: "translated", items: input.items.map((it) => ({ key: it.key, text: `[${input.language}] ${it.text}` })) };
  };
  return { calls, translate };
};

const fakeRepo = (status: "ready" | "checking" | "open" = "ready", existing: string[] = []) => {
  const inserted: ContentRow[] = [];
  const repo: ContentRepo = {
    findExam: async (examId) => (examId === 9 ? { status, doc, rules } : null),
    existing: async () => new Set(existing),
    insert: async (rows) => {
      inserted.push(...rows);
    },
  };
  return { repo, inserted };
};

describe("contentItems / neededSlots", () => {
  it("제시문·질문·공통 질문은 하나씩, 범위 안내는 묶음마다 한 번", () => {
    expect(contentItems(doc, rules).map((i) => i.key)).toEqual([
      "passage:1",
      "prompt:2",
      "followup_sample:4",
      "prompt:3",
      "followup_sample:5",
      "scope:B:allowed:0",
      "scope:B:forbidden:0",
      "scope:B:forbidden:1",
    ]);
  });
  it("자리는 소문항마다 질문·범위 안내 (readiness가 세는 것과 같다)", () => {
    expect(neededSlots(doc).map((s) => `${s.part}:${s.questionId ?? s.subquestionId ?? s.followupSampleId}`)).toEqual([
      "passage:1",
      "prompt:2",
      "scope_guide:2",
      "followup_sample:4",
      "prompt:3",
      "scope_guide:3",
      "followup_sample:5",
    ]);
  });
  it("빠진 번역 수는 언어마다 센다", () => {
    const have = new Set([rowKey({ part: "passage", language: "en", questionId: 1, subquestionId: null, followupSampleId: null })]);
    expect(missingTranslationCounts(doc, have)).toEqual({ en: 6, zh: 7 });
  });
});

describe("rowsFromTranslation", () => {
  const translated = contentItems(doc, rules).map((i) => ({ key: i.key, text: `T ${i.text}` }));
  it("범위 안내는 묶은 글을 소문항마다 같은 글로", () => {
    const rows = rowsFromTranslation(doc, rules, "en", translated)!;
    expect(rows).toHaveLength(7);
    const guides = rows.filter((r) => r.part === "scope_guide");
    expect(guides.map((g) => g.subquestionId)).toEqual([2, 3]);
    expect(guides[0].body).toBe(guides[1].body);
    expect(guides[0].body).toContain("- T 개념");
    expect(rows.find((r) => r.part === "passage")).toEqual({ part: "passage", language: "en", questionId: 1, subquestionId: null, followupSampleId: null, body: "T 제시문" });
  });
  it("하나라도 빠지면 null", () => {
    expect(rowsFromTranslation(doc, rules, "en", translated.filter((t) => t.key !== "scope:B:forbidden:1"))).toBeNull();
    expect(rowsFromTranslation(doc, rules, "en", translated.filter((t) => t.key !== "prompt:3"))).toBeNull();
  });
});

describe("translateExamContentCore", () => {
  it("준비 완료가 아니면 만들지 않는다", async () => {
    const { repo } = fakeRepo("checking");
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9 }, repo, { prompt, translate: t.translate })).toEqual({ ok: false, reason: "not_ready" });
    expect(t.calls).toHaveLength(0);
  });
  it("보이지 않는 시험, 잘못된 번호", async () => {
    const { repo } = fakeRepo();
    const t = { prompt, translate: fakeTranslate().translate };
    expect(await translateExamContentCore({ examId: 8 }, repo, t)).toEqual({ ok: false, reason: "not_found" });
    expect(await translateExamContentCore({ examId: "9" }, repo, t)).toEqual({ ok: false, reason: "invalid" });
  });
  it("두 언어를 옮겨 일곱 줄씩 넣는다", async () => {
    const { repo, inserted } = fakeRepo();
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9 }, repo, { prompt, translate: t.translate })).toEqual({ ok: true, added: { en: 7, zh: 7 } });
    expect(t.calls.map((c) => c.language).sort()).toEqual(["en", "zh"]);
    expect(t.calls[0].glossary).toEqual([]);
    expect(inserted.filter((r) => r.language === "zh").find((r) => r.part === "prompt" && r.subquestionId === 2)?.body).toBe("[zh] 질문 1");
  });
  it("다 있는 언어는 부르지 않고, 빠진 언어는 빠진 줄만 넣는다", async () => {
    const all = neededSlots(doc);
    const existing = [...all.map((s) => rowKey({ ...s, language: "en" })), rowKey({ ...all[0], language: "zh" })];
    const { repo, inserted } = fakeRepo("ready", existing);
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9 }, repo, { prompt, translate: t.translate })).toEqual({ ok: true, added: { en: 0, zh: 6 } });
    expect(t.calls.map((c) => c.language)).toEqual(["zh"]);
    expect(t.calls[0].items).toHaveLength(8); // 같은 낱말을 같게 옮기려고 항목은 전부 넘긴다
    expect(inserted.some((r) => r.part === "passage")).toBe(false);
  });
  it("한 언어가 실패하면 다른 언어는 넣고 실패한 언어를 알린다", async () => {
    const { repo, inserted } = fakeRepo();
    const t = fakeTranslate(["zh"]);
    expect(await translateExamContentCore({ examId: 9 }, repo, { prompt, translate: t.translate })).toEqual({ ok: false, reason: "failed", languages: ["zh"] });
    expect(inserted.every((r) => r.language === "en")).toBe(true);
    expect(inserted).toHaveLength(7);
  });
});
