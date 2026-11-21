// 개념어 대응표 뽑기 (translate-shared.ts 머리말의 [최종 완료] 때 extractGlossary).
// server-only·next/*·"@/" 경로를 쓰지 않는다.

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

import type { AiCallScope } from "../ai/claude";
import { callStructured } from "./common";
import { renderMaterials, type MaterialDoc } from "./materials";
import type { ExamAiPrompt } from "./prompt";
import { dedupe, guard, TAGS, type Failed, type GlossaryTerm, type TranslateDeps } from "./translate-shared";

export type GlossaryInput = {
  prompt: ExamAiPrompt;
  /** 그 시험의 근거 자료 전부 (쪽 글자). */
  materials: MaterialDoc[];
  /** 제시문과 발문 (관련 단원의 개념어를 빠뜨리지 않으려고). */
  examText: string;
};
export type GlossaryRow = GlossaryTerm & {
  koVariants: string[];
  /** 영어가 강의자료에 적힌 것이면 true, AI가 통용 용어를 붙인 것이면 false. 사람이 볼 때 false부터 본다. */
  enFromMaterial: boolean;
  page: number | null;
};
export type GlossaryResult = { outcome: "extracted"; terms: GlossaryRow[] } | Failed;

export async function extractGlossary(input: GlossaryInput, scope: AiCallScope, deps: TranslateDeps): Promise<GlossaryResult> {
  const schema = {
    type: "object",
    properties: {
      terms: {
        type: "array",
        items: {
          type: "object",
          properties: {
            ko: { type: "string" },
            ko_variants: { type: "array", items: { type: "string" } },
            en: { type: "string" },
            en_from_material: { type: "boolean" },
            zh: { type: "string" },
            page: { type: "integer" },
          },
          required: ["ko", "ko_variants", "en", "en_from_material", "zh", "page"],
          additionalProperties: false,
        },
      },
    },
    required: ["terms"],
    additionalProperties: false,
  };
  const content: BetaContentBlockParam[] = [
    { type: "text", text: renderMaterials(input.materials, TAGS) },
    { type: "text", text: `<시험_문항>\n${guard(input.examText)}\n</시험_문항>` },
  ];
  const parsed = await callStructured(deps.call, scope, { prompt: input.prompt, content, schema });
  if (!parsed.ok) return { outcome: "failed", failure: parsed.failure };
  if (!Array.isArray(parsed.value.terms)) return { outcome: "failed", failure: "api_error" };
  const terms = dedupe(
    (parsed.value.terms as unknown[]).flatMap((t): GlossaryRow[] => {
      const o = t as Record<string, unknown> | null;
      if (!o || typeof o.ko !== "string" || !o.ko.trim()) return [];
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return [
        {
          ko: o.ko.trim(),
          koVariants: Array.isArray(o.ko_variants) ? o.ko_variants.flatMap((v) => (typeof v === "string" && v.trim() ? [v.trim()] : [])) : [],
          en: str(o.en),
          zh: str(o.zh),
          enFromMaterial: o.en_from_material === true,
          page: typeof o.page === "number" && Number.isInteger(o.page) && o.page >= 1 ? o.page : null,
        },
      ];
    }),
    (t) => t.ko,
  );
  return { outcome: "extracted", terms };
}
