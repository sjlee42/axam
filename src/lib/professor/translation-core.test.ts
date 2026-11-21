import { describe, expect, it } from "vitest";

import type { ContentInput, ContentResult } from "../exam-ai/translate-content";
import type { GlossaryInput, GlossaryResult, GlossaryRow } from "../exam-ai/translate-glossary";
import type { MaterialDoc } from "../exam-ai/judge";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { Rulebook, SetupDoc } from "./setup-core";
import {
  contentItems,
  glossaryExamText,
  missingTranslationCounts,
  neededSlots,
  rowKey,
  rowsFromTranslation,
  translateExamContentCore,
  type ContentRepo,
  type ContentRow,
  type TranslateContentDeps,
} from "./translation-core";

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

const row = (ko: string): GlossaryRow => ({ ko, koVariants: [], en: ko.toUpperCase(), zh: null, enFromMaterial: false, page: 1 });
const material: MaterialDoc = { materialId: 1, title: "자료", unit: "page", pages: [{ page: 1, body: "x" }] };

const fakeRepo = (
  status: "ready" | "checking" | "open" = "ready",
  existing: string[] = [],
  o: { glossary?: GlossaryRow[] | null; materials?: MaterialDoc[]; offered?: ("en" | "zh")[] } = {},
) => {
  const inserted: ContentRow[] = [];
  let stored: GlossaryRow[] | null = o.glossary === undefined ? null : o.glossary;
  const saved: { version: string; terms: GlossaryRow[] }[] = [];
  const repo: ContentRepo = {
    findExam: async (examId) => (examId === 9 ? { status, doc, rules, foreignLanguages: o.offered ?? ["en", "zh"] } : null),
    existing: async () => new Set(existing),
    insert: async (rows) => {
      inserted.push(...rows);
    },
    glossary: async () => stored,
    materials: async () => o.materials ?? [material],
    saveGlossary: async (_examId, version, terms) => {
      saved.push({ version, terms });
      stored ??= terms;
    },
  };
  return { repo, inserted, saved };
};

const glossaryPrompt: ExamAiPrompt = { version: "tr-glossary-test", text: "g", effort: "low", maxTokens: 100 };

/** 대응표 뽑기 가짜: 늘 두 줄, fail이면 실패. */
const fakeExtract = (fail = false) => {
  const calls: GlossaryInput[] = [];
  const extract = async (input: GlossaryInput): Promise<GlossaryResult> => {
    calls.push(input);
    return fail ? { outcome: "failed", failure: "timeout" } : { outcome: "extracted", terms: [row("수단성"), row("기대")] };
  };
  return { calls, extract };
};

const depsOf = (t: ReturnType<typeof fakeTranslate>, x = fakeExtract()): TranslateContentDeps => ({ prompt, translate: t.translate, glossaryPrompt, extract: x.extract });

/** 두 언어 다 고름 (예전 [번역 만들기]와 같다). */
const BOTH = ["en", "zh"];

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
    expect(await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t))).toEqual({ ok: false, reason: "not_ready" });
    expect(t.calls).toHaveLength(0);
  });
  it("보이지 않는 시험, 잘못된 번호", async () => {
    const { repo } = fakeRepo();
    const t = depsOf(fakeTranslate());
    expect(await translateExamContentCore({ examId: 8, languages: BOTH }, repo, t)).toEqual({ ok: false, reason: "not_found" });
    expect(await translateExamContentCore({ examId: "9", languages: BOTH }, repo, t)).toEqual({ ok: false, reason: "invalid" });
  });
  it("두 언어를 옮겨 일곱 줄씩 넣는다", async () => {
    const { repo, inserted } = fakeRepo();
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t))).toEqual({ ok: true, added: { en: 7, zh: 7 }, glossaryTerms: 2 });
    expect(t.calls.map((c) => c.language).sort()).toEqual(["en", "zh"]);
    expect(t.calls[0].glossary.map((g) => g.ko)).toEqual(["수단성", "기대"]);
    expect(inserted.filter((r) => r.language === "zh").find((r) => r.part === "prompt" && r.subquestionId === 2)?.body).toBe("[zh] 질문 1");
  });
  it("다 있는 언어는 부르지 않고, 빠진 언어는 빠진 줄만 넣는다", async () => {
    const all = neededSlots(doc);
    const existing = [...all.map((s) => rowKey({ ...s, language: "en" })), rowKey({ ...all[0], language: "zh" })];
    const { repo, inserted } = fakeRepo("ready", existing);
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t))).toEqual({ ok: true, added: { en: 0, zh: 6 }, glossaryTerms: 2 });
    expect(t.calls.map((c) => c.language)).toEqual(["zh"]);
    expect(t.calls[0].items).toHaveLength(8); // 같은 낱말을 같게 옮기려고 항목은 전부 넘긴다
    expect(inserted.some((r) => r.part === "passage")).toBe(false);
  });
  it("한 언어가 실패하면 다른 언어는 넣고 실패한 언어를 알린다", async () => {
    const { repo, inserted } = fakeRepo();
    const t = fakeTranslate(["zh"]);
    expect(await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t))).toEqual({ ok: false, reason: "failed", languages: ["zh"] });
    expect(inserted.every((r) => r.language === "en")).toBe(true);
    expect(inserted).toHaveLength(7);
  });
});

describe("translateExamContentCore 고른 언어만", () => {
  it("언어 하나만 고르면 그 언어만 옮겨 넣는다", async () => {
    const { repo, inserted } = fakeRepo();
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages: ["zh"] }, repo, depsOf(t))).toEqual({ ok: true, added: { en: 0, zh: 7 }, glossaryTerms: 2 });
    expect(t.calls.map((c) => c.language)).toEqual(["zh"]);
    expect(inserted).toHaveLength(7);
    expect(inserted.every((r) => r.language === "zh")).toBe(true);
  });

  it("고른 언어의 번역이 이미 다 있으면 부르지 않는다 (다른 언어가 빠져 있어도)", async () => {
    const enDone = neededSlots(doc).map((s) => rowKey({ ...s, language: "en" }));
    const { repo, inserted } = fakeRepo("ready", enDone);
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages: ["en"] }, repo, depsOf(t))).toEqual({ ok: true, added: { en: 0, zh: 0 }, glossaryTerms: 2 });
    expect(t.calls).toHaveLength(0);
    expect(inserted).toHaveLength(0);
  });

  it("시험이 내놓지 않는(꺼 둔) 언어를 고르면 옮기지 않고 invalid", async () => {
    const { repo, inserted } = fakeRepo("ready", [], { offered: ["en"] });
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages: ["en", "zh"] }, repo, depsOf(t))).toEqual({ ok: false, reason: "invalid" });
    expect(t.calls).toHaveLength(0);
    expect(inserted).toHaveLength(0);
  });

  it("대응표는 고른 언어와 상관없이 없을 때 한 번 만든다", async () => {
    const { repo, saved } = fakeRepo();
    const x = fakeExtract();
    await translateExamContentCore({ examId: 9, languages: ["en"] }, repo, depsOf(fakeTranslate(), x));
    expect(x.calls).toHaveLength(1);
    expect(saved).toHaveLength(1);
  });

  it.each([
    ["없음", undefined],
    ["배열이 아님", "en"],
    ["빈 배열", []],
    ["모르는 언어", ["en", "ja"]],
    ["한국어", ["ko"]],
    ["겹침", ["en", "en"]],
    ["글자가 아닌 값", [1]],
  ])("languages가 잘못되면(%s) 시험을 읽지도 부르지도 않고 invalid", async (_name, languages) => {
    const { repo } = fakeRepo();
    let looked = false;
    const findExam = repo.findExam;
    repo.findExam = async (id) => ((looked = true), findExam(id));
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages }, repo, depsOf(t))).toEqual({ ok: false, reason: "invalid" });
    expect(looked).toBe(false);
    expect(t.calls).toHaveLength(0);
  });
});

describe("translateExamContentCore 개념어 대응표", () => {
  it("없으면 근거 자료와 문항 글로 한 번 뽑아 저장하고 그 표로 옮긴다", async () => {
    const { repo, saved } = fakeRepo();
    const t = fakeTranslate();
    const x = fakeExtract();
    await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t, x));
    expect(x.calls).toHaveLength(1);
    expect(x.calls[0].materials).toEqual([material]);
    expect(x.calls[0].examText).toBe(glossaryExamText(doc));
    expect(x.calls[0].examText).toContain("질문 2");
    expect(saved).toEqual([{ version: "tr-glossary-test", terms: [row("수단성"), row("기대")] }]);
  });
  it("이미 있으면 다시 뽑지 않고 저장된 표를 쓴다 (빈 표도 있는 표다)", async () => {
    for (const stored of [[row("동기")], []]) {
      const { repo, saved } = fakeRepo("ready", [], { glossary: stored });
      const t = fakeTranslate();
      const x = fakeExtract();
      expect(await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t, x))).toEqual({ ok: true, added: { en: 7, zh: 7 }, glossaryTerms: stored.length });
      expect(x.calls).toHaveLength(0);
      expect(saved).toHaveLength(0);
      expect(t.calls.every((c) => c.glossary === stored)).toBe(true);
    }
  });
  it("번역이 다 있어도 대응표가 없으면 뽑는다 (답안 번역이 쓴다)", async () => {
    const all = neededSlots(doc).flatMap((s) => [rowKey({ ...s, language: "en" }), rowKey({ ...s, language: "zh" })]);
    const { repo, saved } = fakeRepo("ready", all);
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t))).toEqual({ ok: true, added: { en: 0, zh: 0 }, glossaryTerms: 2 });
    expect(saved).toHaveLength(1);
    expect(t.calls).toHaveLength(0);
  });
  it("근거 자료가 없으면 부르지 않고 빈 표를 저장한다", async () => {
    const { repo, saved } = fakeRepo("ready", [], { materials: [] });
    const x = fakeExtract();
    await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(fakeTranslate(), x));
    expect(x.calls).toHaveLength(0);
    expect(saved).toEqual([{ version: "tr-glossary-test", terms: [] }]);
  });
  it("뽑기가 실패하면 저장도 문항 번역도 하지 않는다", async () => {
    const { repo, saved, inserted } = fakeRepo();
    const t = fakeTranslate();
    expect(await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t, fakeExtract(true)))).toEqual({ ok: false, reason: "glossary_failed" });
    expect(saved).toHaveLength(0);
    expect(t.calls).toHaveLength(0);
    expect(inserted).toHaveLength(0);
  });
  it("그사이 다른 요청이 넣은 표가 있으면 그 표를 쓴다", async () => {
    const { repo } = fakeRepo();
    const other = [row("다른")];
    repo.saveGlossary = async () => {}; // 이미 있어 건너뜀
    let first = true;
    repo.glossary = async () => (first ? ((first = false), null) : other);
    const t = fakeTranslate();
    await translateExamContentCore({ examId: 9, languages: BOTH }, repo, depsOf(t));
    expect(t.calls.every((c) => c.glossary === other)).toBe(true);
  });
});
