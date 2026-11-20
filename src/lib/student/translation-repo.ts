// 답안 번역(attempt-translation-core)과 번역 확인(translation-check-core)의 DB 쪽 (서버 열쇠 클라이언트를 받아서 쓴다).
// 번역 작업은 서버 안에서만 번역문(sentence_translations)을 읽고 쓴다. 학생 화면으로 나가는 것은 번역 확인 줄의 원문·역번역뿐이다
// (서버 규칙 2: 학생은 자기 답안의 한국어 번역을 보지 않는다). 교수 쓰기([번역 만들기])도 교수 확인 뒤 같은 repo를 쓴다.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { AttemptTranslationRepo } from "../attempt-translation-core";
import type { Database } from "../supabase/database.types";
import type { CheckRow, TranslationCheckRepo } from "./translation-check-core";

type Db = SupabaseClient<Database>;
type Actor = "student" | "system" | "professor";

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

const ids = (xs: number[]) => (xs.length ? xs : [0]);

/** 그 응시의 답안 칸 (소문항 순서대로, 질문·제시문 포함). */
async function answersOf(db: Db, attemptId: number) {
  const { data, error } = await db
    .from("answers")
    .select("id, subquestion_id, subquestions!inner (position, prompt, questions!inner (position, passage))")
    .eq("attempt_id", attemptId);
  if (error) fail("answers lookup", error);
  return [...data].sort(
    (a, b) => a.subquestions.questions.position - b.subquestions.questions.position || a.subquestions.position - b.subquestions.position || a.id - b.id,
  );
}

export function createAttemptTranslationRepo(db: Db): AttemptTranslationRepo {
  return {
    async load(attemptId) {
      const { data: attempt, error } = await db.from("attempts").select("exam_id, language").eq("id", attemptId).maybeSingle();
      if (error) fail("attempts lookup", error);
      if (!attempt) return null;
      const answers = await answersOf(db, attemptId);
      const { data: sentences, error: sError } = await db
        .from("sentences")
        .select("id, answer_id, is_followup, position, body, sentence_translations (id, body), translation_checks (sentence_id)")
        .in("answer_id", ids(answers.map((a) => a.id)));
      if (sError) fail("sentences lookup", sError);
      return {
        examId: attempt.exam_id,
        language: attempt.language,
        checksExist: sentences.some((s) => s.translation_checks !== null),
        answers: answers.map((a) => ({
          answerId: a.id,
          passage: a.subquestions.questions.passage,
          subquestionPrompt: a.subquestions.prompt,
          sentences: sentences
            .filter((s) => s.answer_id === a.id)
            .map((s) => ({
              id: s.id,
              isFollowup: s.is_followup,
              position: s.position,
              body: s.body,
              ko: [...s.sentence_translations].sort((x, y) => y.id - x.id)[0]?.body ?? null,
            })),
        })),
      };
    },
    async insertTranslations(rows) {
      if (rows.length === 0) return;
      const { error } = await db.from("sentence_translations").insert(rows.map((r) => ({ sentence_id: r.sentenceId, body: r.body })));
      if (error) fail("sentence_translations insert", error);
    },
    async insertChecks(rows) {
      if (rows.length === 0) return;
      const { error } = await db
        .from("translation_checks")
        .upsert(rows.map((r) => ({ sentence_id: r.sentenceId, back_translation: r.backTranslation })), { onConflict: "sentence_id", ignoreDuplicates: true });
      if (error) fail("translation_checks insert", error);
    },
  };
}

export function createTranslationCheckRepo(db: Db, actor: Actor): TranslationCheckRepo {
  return {
    async checks(attemptId) {
      const answers = await answersOf(db, attemptId);
      const order = new Map(answers.map((a, i) => [a.id, i]));
      const { data, error } = await db
        .from("translation_checks")
        .select("sentence_id, back_translation, agrees, sentences!inner (answer_id, is_followup, position, body)")
        .in("sentences.answer_id", ids(answers.map((a) => a.id)));
      if (error) fail("translation_checks lookup", error);
      const subOf = new Map(answers.map((a) => [a.id, a.subquestion_id]));
      const rank = (c: (typeof data)[number]) => [order.get(c.sentences.answer_id) ?? 0, Number(c.sentences.is_followup), c.sentences.position];
      return [...data]
        .sort((x, y) => {
          const [a, b] = [rank(x), rank(y)];
          return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
        })
        .map(
          (c): CheckRow => ({
            sentenceId: c.sentence_id,
            subquestionId: subOf.get(c.sentences.answer_id)!,
            isFollowup: c.sentences.is_followup,
            position: c.sentences.position,
            original: c.sentences.body,
            backTranslation: c.back_translation,
            replied: c.agrees !== null,
          }),
        );
    },
    async reply(rows) {
      const now = new Date().toISOString();
      for (const r of rows) {
        const { error } = await db
          .from("translation_checks")
          .update({ agrees: r.agrees, memo: r.memo, replied_at: now })
          .eq("sentence_id", r.sentenceId)
          .is("agrees", null);
        if (error) fail("translation_checks reply", error);
      }
    },
    async setMemoKo(rows) {
      for (const r of rows) {
        const { error } = await db.from("translation_checks").update({ memo_ko: r.memoKo }).eq("sentence_id", r.sentenceId).is("memo_ko", null);
        if (error) fail("translation_checks memo_ko", error);
      }
    },
    async changeStatus(attemptId, from, to) {
      const { data, error } = await db.rpc("change_attempt_status", { p_attempt_id: attemptId, p_from: from, p_to: to, p_actor: actor });
      if (error) fail("change_attempt_status", error);
      return data === true;
    },
  };
}
