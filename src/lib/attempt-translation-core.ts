// 외국어 응시의 답안 번역과 번역 확인 준비 (구현순서 B-6·B-7, FRD 10절). next/*·server-only에 기대지 않는다.
// 학생 모듈(확인 질문이 끝난 뒤 번역 확인 화면)과 교수 쓰기(답안지의 [번역 만들기])가 같이 쓴다. DB는 repo, AI는 deps로 받는다.
//
// - 답안 칸마다 답안 문장과 확인 답변 문장을 따로 옮긴다 (translateSentences, 문장 번호 유지). 칸끼리는 동시에.
//   한 칸의 문장은 전부 넘긴다 (앞뒤 문장이 있어야 읽힌다). 이미 번역이 있는 문장은 다시 넣지 않는다 → 멈췄다 다시 불러도 된다.
// - 번역 확인(check): 옮긴 한국어를 응시 언어로 되돌리고(backTranslate, 원문은 보지 않는다) 원문·번역·역번역을 견줘
//   뜻이 달라진 문장만 translation_checks에 넣는다 (학생에게 보여 줄 역번역과 함께). 이미 확인 줄이 있는 칸은 다시 하지 않는다.
//   칸 단위로 건너뛰므로, 일부 칸만 실패했을 때 다시 부르면 줄이 없는 칸(실패한 칸, 뜻이 그대로였던 칸)을 다시 견준다.
// - AI가 실패해도 응시를 붙잡지 않는다: 실패한 칸은 세어 돌려주고, 번역은 교수가 답안지에서 다시 만들 수 있다.
// - 원문은 고치지 않는다. 번역문은 sentence_translations에 따로 쌓는다.
// - 개념어 대응표: 시험의 표(exam_glossaries, [번역 만들기] 때 뽑은 것)를 번역·역번역에 넘긴다. 표가 없는 시험은 빈 표로 옮긴다.
//   번역이 돌려주는 개념어 짝(이 칸에서 대응표 용어로 옮긴 말)은 translation_terms에 쌓는다 (번역 확인 화면·교수 답안지).
import type { AiCallScope } from "./ai/claude";
import { retry } from "./exam-ai/common";
import type { ExamAiPrompt } from "./exam-ai/prompt";
import type { BackInput, BackResult, CheckInput, CheckResult, GlossaryTerm, SentencesInput, SentencesResult } from "./exam-ai/translate";
import { isForeignLanguage, type ForeignLanguage } from "./languages";
import type { Database } from "./supabase/database.types";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export type SentenceRow = {
  id: number;
  isFollowup: boolean;
  position: number;
  body: string;
  /** 가장 최근 번역문. 없으면 null. */
  ko: string | null;
  /** 번역 확인 줄(translation_checks)이 있는지. 없으면 false로 본다. */
  checked?: boolean;
};

export type AnswerSentences = { answerId: number; passage: string; subquestionPrompt: string; sentences: SentenceRow[] };

export type AttemptTranslationRepo = {
  /** 응시의 시험·언어, 답안 칸마다 문장과 번역(문장마다 번역 확인 줄이 있는지도). 응시가 없으면 null. */
  load(
    attemptId: number,
  ): Promise<{ examId: number; language: ExamLanguage | null; glossary: GlossaryTerm[]; answers: AnswerSentences[] } | null>;
  insertTranslations(rows: { sentenceId: number; body: string }[]): Promise<void>;
  /** 같은 짝이 이미 있으면 건너뛴다. */
  insertTerms(rows: { answerId: number; isFollowup: boolean; source: string; ko: string }[]): Promise<void>;
  /** 같은 문장에 이미 확인 줄이 있으면 건너뛴다. */
  insertChecks(rows: { sentenceId: number; backTranslation: string }[]): Promise<void>;
};

export type AttemptTranslationDeps = {
  prompts: { answer: ExamAiPrompt; back: ExamAiPrompt; check: ExamAiPrompt };
  translate: (input: SentencesInput, scope: AiCallScope) => Promise<SentencesResult>;
  back: (input: BackInput, scope: AiCallScope) => Promise<BackResult>;
  check: (input: CheckInput, scope: AiCallScope) => Promise<CheckResult>;
};

export type AttemptTranslationResult =
  | { ok: false; reason: "not_found" }
  /** 한국어 응시이거나 언어를 고르기 전: 할 일이 없다. */
  | { ok: true; skipped: true }
  | {
      ok: true;
      skipped: false;
      /** 이번에 넣은 번역문 수. */
      translated: number;
      /** 번역(또는 확인)이 실패한 칸 수 (답안 칸 × 답안/확인 답변). */
      failed: number;
      /** 뜻이 달라졌다고 넣은 확인 줄 수. 확인을 하지 않았으면 null. */
      changed: number | null;
    };

export async function translateAttemptCore(
  attemptId: number,
  repo: AttemptTranslationRepo,
  deps: AttemptTranslationDeps,
  opts: { check: boolean },
): Promise<AttemptTranslationResult> {
  const data = await repo.load(attemptId);
  if (!data) return { ok: false, reason: "not_found" };
  if (!isForeignLanguage(data.language)) return { ok: true, skipped: true };
  const language: ForeignLanguage = data.language;
  const glossary = data.glossary;
  const scope: AiCallScope = { purpose: "translation", examId: data.examId, attemptId };

  // 칸 = (답안 칸, 답안/확인 답변)
  const groups = data.answers.flatMap((a) =>
    [false, true].map((isFollowup) => ({ answer: a, isFollowup, sentences: a.sentences.filter((s) => s.isFollowup === isFollowup).sort((x, y) => x.position - y.position) })),
  ).filter((g) => g.sentences.length > 0);

  let translated = 0;
  let failed = 0;
  let changed: number | null = opts.check ? 0 : null;

  await Promise.all(
    groups.map(async ({ answer, isFollowup, sentences }) => {
      // 1. 번역
      const ko = new Map(sentences.flatMap((s) => (s.ko ? [[s.position, s.ko] as const] : [])));
      if (ko.size < sentences.length) {
        const r = await retry(() =>
          deps.translate(
            {
              prompt: deps.prompts.answer,
              language,
              glossary,
              context: { passage: answer.passage, subquestionPrompt: answer.subquestionPrompt },
              sentences: sentences.map((s) => ({ position: s.position, body: s.body })),
            },
            scope,
          ),
        );
        if (r.outcome === "failed") {
          failed++;
          return;
        }
        const fresh = sentences.filter((s) => !ko.has(s.position));
        const byPos = new Map(r.sentences.map((x) => [x.position, x.ko]));
        const rows = fresh.flatMap((s) => (byPos.has(s.position) ? [{ sentenceId: s.id, body: byPos.get(s.position)! }] : []));
        await repo.insertTranslations(rows);
        await repo.insertTerms(r.terms.map((t) => ({ answerId: answer.answerId, isFollowup, source: t.source, ko: t.ko })));
        translated += rows.length;
        for (const s of fresh) if (byPos.has(s.position)) ko.set(s.position, byPos.get(s.position)!);
      }

      // 2. 번역 확인 (뜻이 달라진 문장만). 확인 줄이 이미 있는 칸은 끝난 칸이다. 번역이 빠진 문장이 남았으면 견줄 수 없다.
      if (changed === null || sentences.some((s) => s.checked)) return;
      if (ko.size < sentences.length) {
        failed++;
        return;
      }
      const back = await retry(() =>
        deps.back({ prompt: deps.prompts.back, language, glossary, sentences: sentences.map((s) => ({ position: s.position, ko: ko.get(s.position)! })) }, scope),
      );
      if (back.outcome === "failed") {
        failed++;
        return;
      }
      const backBy = new Map(back.sentences.map((x) => [x.position, x.text]));
      const verdict = await retry(() =>
        deps.check(
          { prompt: deps.prompts.check, language, rows: sentences.map((s) => ({ position: s.position, original: s.body, ko: ko.get(s.position)!, back: backBy.get(s.position)! })) },
          scope,
        ),
      );
      if (verdict.outcome === "failed") {
        failed++;
        return;
      }
      const rows = verdict.rows.filter((v) => v.changed).flatMap((v) => {
        const s = sentences.find((x) => x.position === v.position);
        return s ? [{ sentenceId: s.id, backTranslation: backBy.get(v.position)! }] : [];
      });
      await repo.insertChecks(rows);
      changed = (changed ?? 0) + rows.length;
    }),
  );

  return { ok: true, skipped: false, translated, failed, changed };
}
