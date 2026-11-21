// 문항 번역과 범위 안내 (translate-shared.ts 머리말의 [최종 완료] 때 translateContent).
// server-only·next/*·"@/" 경로를 쓰지 않는다.

import type { AiCallScope } from "../ai/claude";
import type { ForeignLanguage } from "../languages";
import { protectCodeBlocks, restoreCodeBlocks } from "./code-fence";
import { callStructured } from "./common";
import type { BundleRules } from "./judge";
import type { ExamAiPrompt } from "./prompt";
import { glossaryBlock, guard, numberedSchema, readNumbered, TRANSLATION_LANGUAGE_NAME, type Failed, type GlossaryTerm, type TranslateDeps } from "./translate-shared";

export type ContentKind = "passage" | "prompt" | "scope_item" | "followup_sample";
/** key는 부르는 쪽이 정한다 (예: "passage:12", "prompt:31"). 같은 key로 돌아온다. */
export type ContentItem = { key: string; kind: ContentKind; text: string };

export type ContentInput = {
  prompt: ExamAiPrompt;
  language: ForeignLanguage;
  glossary: GlossaryTerm[];
  /** 한 시험의 항목 전부를 한 번에 넘긴다 (같은 낱말이 항목마다 다르게 옮겨지지 않게). */
  items: ContentItem[];
};
export type ContentResult = { outcome: "translated"; items: { key: string; text: string }[] } | Failed;

export async function translateContent(input: ContentInput, scope: AiCallScope, deps: TranslateDeps): Promise<ContentResult> {
  if (input.items.length === 0) return { outcome: "translated", items: [] };
  // 코드 블록은 옮기지 않는다 (FRD 4절). 모델에는 자리표시만 보내고, 받은 번역문에 원문 블록을 되끼운다.
  const guarded = input.items.map((it) => protectCodeBlocks(it.text));
  const text = [
    `<옮길_언어>${TRANSLATION_LANGUAGE_NAME[input.language]}</옮길_언어>`,
    glossaryBlock(input.glossary, input.language),
    "<항목>",
    ...input.items.map((it, i) => `<글 번호="${i + 1}" 종류="${it.kind}">\n${guard(guarded[i].text)}\n</글>`),
    "</항목>",
  ].join("\n");
  const parsed = await callStructured(deps.call, scope, { prompt: input.prompt, content: [{ type: "text", text }], schema: numberedSchema("items", "text") });
  if (!parsed.ok) return { outcome: "failed", failure: parsed.failure };
  const rows = readNumbered(parsed.value, "items", "text", input.items.map((_, i) => i + 1));
  if (!rows) return { outcome: "failed", failure: "api_error" };
  // 모델에는 번호로만 넘긴다 (key에 든 글자를 옮기거나 바꿔 쓰지 못하게). 여기서 key로 되돌린다.
  const restored = input.items.map((it, i) => ({ key: it.key, text: restoreCodeBlocks(rows.get(i + 1)!, guarded[i].blocks) }));
  // 자리표시가 하나라도 빠지거나 바뀌었으면 통째로 실패 (코드가 사라지거나 번역된 글을 저장하지 않는다).
  if (restored.some((r) => r.text === null)) return { outcome: "failed", failure: "api_error" };
  return { outcome: "translated", items: restored.map((r) => ({ key: r.key, text: r.text! })) };
}

/** 범위 안내의 줄을 문항 번역 항목으로 편다. 묶음마다 한 번만 넣는다 (같은 묶음이면 모든 소문항이 같은 글을 본다). */
export function scopeGuideItems(bundle: string, rules: Pick<BundleRules, "allowed" | "forbidden">): ContentItem[] {
  return [
    ...rules.allowed.map((text, i) => ({ key: `scope:${bundle}:allowed:${i}`, kind: "scope_item" as const, text })),
    ...rules.forbidden.map((text, i) => ({ key: `scope:${bundle}:forbidden:${i}`, kind: "scope_item" as const, text })),
  ];
}

const SCOPE_HEADING: Record<ForeignLanguage, { allowed: string; forbidden: string }> = {
  en: { allowed: "The exam AI can help with:", forbidden: "The exam AI will not help with:" },
  zh: { allowed: "考试AI可以帮助：", forbidden: "考试AI不会做：" },
};

/**
 * 옮긴 줄들을 범위 안내 번역문 하나로 묶는다 (content_translations의 scope_guide.body, 화면은 줄바꿈 그대로 보여 준다).
 * 머리말은 코드에 고정한다. 모든 시험·모든 학생이 같은 머리말을 본다. 줄이 하나라도 빠졌으면 null.
 */
export function composeScopeGuide(
  language: ForeignLanguage,
  bundle: string,
  rules: Pick<BundleRules, "allowed" | "forbidden">,
  translated: { key: string; text: string }[],
): string | null {
  const byKey = new Map(translated.map((t) => [t.key, t.text]));
  const lines = (side: "allowed" | "forbidden") => rules[side].map((_, i) => byKey.get(`scope:${bundle}:${side}:${i}`));
  const allowed = lines("allowed");
  const forbidden = lines("forbidden");
  if ([...allowed, ...forbidden].some((l) => l === undefined)) return null;
  const head = SCOPE_HEADING[language];
  return [head.allowed, ...allowed.map((l) => `- ${l}`), "", head.forbidden, ...forbidden.map((l) => `- ${l}`)].join("\n");
}
