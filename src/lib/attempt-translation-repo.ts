// attempt-translation-core의 AttemptTranslationRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것. 클라이언트는 받아서 쓴다.
// 번역 작업은 서버 안에서만 번역문(sentence_translations)을 읽고 쓴다 (서버 규칙 2: 학생은 자기 답안의 한국어 번역을 보지 않는다).
// 학생 번역 확인과 교수 답안지의 [번역 만들기](교수 확인 뒤)가 같이 쓴다.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { AttemptTranslationRepo } from "./attempt-translation-core";
import type { GlossaryRow } from "./exam-ai/translate";
import { parseGlossary } from "./glossary";
import { latestById } from "./latest";
import type { Database } from "./supabase/database.types";

type Db = SupabaseClient<Database>;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

/** in(...)에 빈 목록을 넘기지 않으려고 없는 번호 0을 넣는다. */
export const idsOrNone = (xs: number[]) => (xs.length ? xs : [0]);

/** 그 응시의 답안 칸 (소문항 순서대로, 질문·제시문 포함). 번역 확인 repo(student/translation-repo)도 쓴다. */
export async function answersOf(db: Db, attemptId: number) {
  const { data, error } = await db
    .from("answers")
    .select("id, subquestion_id, subquestions!inner (position, prompt, questions!inner (position, passage))")
    .eq("attempt_id", attemptId);
  if (error) fail("answers lookup", error);
  return [...data].sort(
    (a, b) => a.subquestions.questions.position - b.subquestions.questions.position || a.subquestions.position - b.subquestions.position || a.id - b.id,
  );
}

/** 그 시험의 개념어 대응표 (exam_glossaries). 아직 뽑지 않았으면 null. 문항 번역·답안 번역·메모 번역이 같은 표를 쓴다. */
export async function examGlossary(db: Db, examId: number): Promise<GlossaryRow[] | null> {
  const { data, error } = await db.from("exam_glossaries").select("terms").eq("exam_id", examId).maybeSingle();
  if (error) fail("exam_glossaries lookup", error);
  return data ? parseGlossary(data.terms) : null;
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
        .in("answer_id", idsOrNone(answers.map((a) => a.id)));
      if (sError) fail("sentences lookup", sError);
      return {
        examId: attempt.exam_id,
        language: attempt.language,
        glossary: (await examGlossary(db, attempt.exam_id)) ?? [],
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
              ko: latestById(s.sentence_translations)?.body ?? null,
            })),
        })),
      };
    },
    async insertTranslations(rows) {
      if (rows.length === 0) return;
      const { error } = await db.from("sentence_translations").insert(rows.map((r) => ({ sentence_id: r.sentenceId, body: r.body })));
      if (error) fail("sentence_translations insert", error);
    },
    async insertTerms(rows) {
      if (rows.length === 0) return;
      const { error } = await db
        .from("translation_terms")
        .upsert(rows.map((r) => ({ answer_id: r.answerId, is_followup: r.isFollowup, source: r.source, ko: r.ko })), {
          onConflict: "answer_id,is_followup,source,ko",
          ignoreDuplicates: true,
        });
      if (error) fail("translation_terms insert", error);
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
