// 답안지의 [번역 만들기]와 [다시 번역] (구현순서 C-5-5·C-5-7). next/*·server-only에 기대지 않는다. DB 확인은 repo, 번역은 translate로 받는다.
//
// - 끝난(완료) 외국어 응시에서 번역이 빠진 문장만 옮긴다 (번역 확인 단계에서 AI가 실패했거나 마감으로 건너뛴 응시).
// - 번역 확인(학생에게 묻기)은 하지 않는다. 옮기는 일은 학생 번역 확인과 같은 조립(lib/attempt-translation.ts)이 한다.
// - 응시가 교수에게 보이는지(그 시험의 응시인지) 먼저 확인한다. 안 보이면 없는 응시와 같이 not_found.
// - 한국어 응시는 할 일이 없어 0건으로 돌려준다.
import type { AiCallScope } from "../ai/claude";
import type { AttemptTranslationRepo, AttemptTranslationResult } from "../attempt-translation-core";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { SentencesInput, SentencesResult } from "../exam-ai/translate";
import { isPositiveInt } from "../ids";
import { isForeignLanguage } from "../languages";
import type { Database } from "../supabase/database.types";

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

export type SheetTranslationRepo = {
  /** 교수의 로그인 정보로 보이는, 그 시험의 응시 상태. 안 보이면 null. */
  findAttemptStatus(examId: number, attemptId: number): Promise<AttemptStatus | null>;
};

export type SheetTranslationResult = { ok: true; translated: number; failed: number } | { ok: false; reason: "not_found" | "not_completed" };

export async function translateSheetCore(
  input: { examId: unknown; attemptId: unknown },
  repo: SheetTranslationRepo,
  translate: (attemptId: number) => Promise<AttemptTranslationResult>,
): Promise<SheetTranslationResult> {
  const { examId, attemptId } = input ?? {};
  if (!isPositiveInt(examId) || !isPositiveInt(attemptId)) return { ok: false, reason: "not_found" };
  const status = await repo.findAttemptStatus(examId, attemptId);
  if (status === null) return { ok: false, reason: "not_found" };
  if (status !== "completed") return { ok: false, reason: "not_completed" };
  const r = await translate(attemptId);
  if (!r.ok) return r;
  return r.skipped ? { ok: true, translated: 0, failed: 0 } : { ok: true, translated: r.translated, failed: r.failed };
}

// ── [다시 번역] ──────────────────────────────────────────────────────────────
// - 끝난 외국어 응시에서 이미 번역이 있는 문장 하나를 다른 방식으로 한 번 더 옮겨 sentence_translations에 한 줄 더 쌓는다 (앞 번역은 그대로).
// - 칸(답안 칸 × 답안/확인 답변)의 문장은 전부 넘기고 그 문장 번호와 앞 번역만 retranslate로 준다 (translateSentences).
// - 문장마다 한 번만 (FRD 10절 "다른 방식의 번역을 하나 더"). 그래도 애매하면 교수가 "직접 물어볼 학생"(번역이 의심스러움)으로 표시한다.
// - 개념어 짝(terms)은 쌓지 않는다. 처음 번역 때 쌓은 짝을 그대로 보인다.

export type RetranslateRepo = SheetTranslationRepo &
  Pick<AttemptTranslationRepo, "load" | "insertTranslations"> & {
    /** 그 문장의 번역문 전부, 오래된 것부터. */
    translationsOf(sentenceId: number): Promise<string[]>;
  };

export type RetranslateDeps = {
  prompt: ExamAiPrompt;
  translate: (input: SentencesInput, scope: AiCallScope) => Promise<SentencesResult>;
};

export type RetranslateResult = { ok: true } | { ok: false; reason: "not_found" | "not_completed" | "no_translation" | "already" | "failed" };

export async function retranslateSentenceCore(
  input: { examId: unknown; attemptId: unknown; sentenceId: unknown },
  repo: RetranslateRepo,
  deps: RetranslateDeps,
): Promise<RetranslateResult> {
  const { examId, attemptId, sentenceId } = input ?? {};
  if (!isPositiveInt(examId) || !isPositiveInt(attemptId) || !isPositiveInt(sentenceId)) return { ok: false, reason: "not_found" };
  const status = await repo.findAttemptStatus(examId, attemptId);
  if (status === null) return { ok: false, reason: "not_found" };
  if (status !== "completed") return { ok: false, reason: "not_completed" };

  const data = await repo.load(attemptId);
  if (!data || !isForeignLanguage(data.language)) return { ok: false, reason: "not_found" };
  const answer = data.answers.find((a) => a.sentences.some((s) => s.id === sentenceId));
  const target = answer?.sentences.find((s) => s.id === sentenceId);
  if (!answer || !target) return { ok: false, reason: "not_found" };

  const previous = await repo.translationsOf(sentenceId);
  if (previous.length === 0) return { ok: false, reason: "no_translation" };
  if (previous.length > 1) return { ok: false, reason: "already" };

  const sentences = answer.sentences.filter((s) => s.isFollowup === target.isFollowup).sort((x, y) => x.position - y.position);
  const r = await deps.translate(
    {
      prompt: deps.prompt,
      language: data.language,
      glossary: data.glossary,
      context: { passage: answer.passage, subquestionPrompt: answer.subquestionPrompt },
      sentences: sentences.map((s) => ({ position: s.position, body: s.body })),
      retranslate: { positions: [target.position], previous: [{ position: target.position, ko: previous[0] }] },
    },
    { purpose: "translation", examId: data.examId, attemptId },
  );
  const ko = r.outcome === "translated" ? r.sentences.find((s) => s.position === target.position)?.ko : undefined;
  if (!ko) return { ok: false, reason: "failed" };
  await repo.insertTranslations([{ sentenceId, body: ko }]);
  return { ok: true };
}
