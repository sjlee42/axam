// 번역 확인(translation-check-core)의 DB 쪽 (서버 열쇠 클라이언트를 받아서 쓴다). 답안 번역 repo는 lib/attempt-translation-repo.ts.
// 학생 화면으로 나가는 것은 번역 확인 줄의 원문·역번역과 개념어 짝(학생이 쓴 말 ↔ 한국어 용어, FRD 10절)뿐이다
// (서버 규칙 2: 학생은 자기 답안의 한국어 번역문을 보지 않는다).
import type { SupabaseClient } from "@supabase/supabase-js";

import { answersOf, idsOrNone } from "../attempt-translation-repo";
import { uniqueTerms } from "../glossary";
import type { Database } from "../supabase/database.types";
import type { CheckRow, TranslationCheckRepo } from "./translation-check-core";

type Db = SupabaseClient<Database>;
type Actor = "student" | "system" | "professor";

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

export function createTranslationCheckRepo(db: Db, actor: Actor): TranslationCheckRepo {
  return {
    async checks(attemptId) {
      const answers = await answersOf(db, attemptId);
      const order = new Map(answers.map((a, i) => [a.id, i]));
      const { data, error } = await db
        .from("translation_checks")
        .select("sentence_id, back_translation, agrees, sentences!inner (answer_id, is_followup, position, body)")
        .in("sentences.answer_id", idsOrNone(answers.map((a) => a.id)));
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
    async terms(attemptId) {
      const answers = await answersOf(db, attemptId);
      const order = new Map(answers.map((a, i) => [a.id, i]));
      const { data, error } = await db.from("translation_terms").select("id, answer_id, is_followup, source, ko").in("answer_id", idsOrNone(answers.map((a) => a.id)));
      if (error) fail("translation_terms lookup", error);
      const sorted = [...data].sort((x, y) => (order.get(x.answer_id) ?? 0) - (order.get(y.answer_id) ?? 0) || Number(x.is_followup) - Number(y.is_followup) || x.id - y.id);
      return uniqueTerms(sorted.map((t) => ({ source: t.source, ko: t.ko })));
    },
    async setMissed(attemptId, missed) {
      const q = missed
        ? db.from("attempts").update({ translation_check_missed_at: new Date().toISOString() }).eq("id", attemptId).is("translation_check_missed_at", null)
        : db.from("attempts").update({ translation_check_missed_at: null }).eq("id", attemptId);
      const { error } = await q;
      if (error) fail("attempts translation_check_missed_at", error);
    },
    async changeStatus(attemptId, from, to) {
      const { data, error } = await db.rpc("change_attempt_status", { p_attempt_id: attemptId, p_from: from, p_to: to, p_actor: actor });
      if (error) fail("change_attempt_status", error);
      return data === true;
    },
  };
}
