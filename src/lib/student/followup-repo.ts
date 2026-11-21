// followup-core의 FollowupRepo·FollowupWriteRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것.
// 확인 질문을 만들려고 서버가 읽는 것(교수가 골라 둔 공통 질문과 그 번역, 문장의 사람의 몫 표시)은 브라우저로 보내지 않는다.
// 학생 화면에 나가는 것은 만든 질문(followup_questions)과 인용한 문장의 글뿐이다 (exam-repo.ts).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { BundleRules } from "../exam-ai/judge";
import type { Bundle } from "../db-enums";
import { isFollowupQuestionRefused, isPastDeadline, isUniqueViolation, isWrongStage } from "../db-errors";
import type { Database } from "../supabase/database.types";
import { latestBody } from "./exam-repo";
import type { FollowupAnswerContext, FollowupRepo, FollowupWriteRepo } from "./followup-core";

type Db = SupabaseClient<Database>;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

export function createFollowupRepo(db: Db): FollowupRepo {
  return {
    async loadPrepareContext(attemptId, examId, language) {
      const [exam, answers] = await Promise.all([
        db.from("exams").select("rulebooks (rules)").eq("id", examId).single(),
        db
          .from("answers")
          .select("id, subquestion_id, subquestions!inner (prompt, bundle, questions!inner (exam_id, passage))")
          .eq("attempt_id", attemptId)
          .order("id"),
      ]);
      if (exam.error) fail("exams lookup", exam.error);
      if (answers.error) fail("answers lookup", answers.error);
      const mine = answers.data.filter((a) => a.subquestions.questions.exam_id === examId);
      const answerIds = mine.map((a) => a.id);
      const subIds = mine.map((a) => a.subquestion_id);
      const ids = (xs: number[]) => (xs.length ? xs : [0]);

      const [sentences, turns, questions, samples] = await Promise.all([
        db
          .from("sentences")
          .select("id, answer_id, position, body, is_human_part")
          .in("answer_id", ids(answerIds))
          .eq("is_followup", false)
          .order("position"),
        db.from("ai_turns").select("answer_id, reply").in("answer_id", ids(answerIds)).eq("outcome", "answered").order("id"),
        db.from("followup_questions").select("answer_id").in("answer_id", ids(answerIds)),
        db.from("followup_samples").select("id, subquestion_id, kind, body").in("subquestion_id", ids(subIds)).eq("is_common", true).order("id"),
      ]);
      if (sentences.error) fail("sentences lookup", sentences.error);
      if (turns.error) fail("ai_turns lookup", turns.error);
      if (questions.error) fail("followup_questions lookup", questions.error);
      if (samples.error) fail("followup_samples lookup", samples.error);

      // 공통 질문은 소문항마다 처음 고른 것 하나. 응시 언어 번역이 있으면 그 글 (장애 때 쓰므로 [최종 완료] 때 미리 만들어 둔다).
      const commonBySub = new Map<number, (typeof samples.data)[number]>();
      for (const f of samples.data) if (!commonBySub.has(f.subquestion_id)) commonBySub.set(f.subquestion_id, f);
      const translated = new Map<number, string>();
      if (language !== "ko" && commonBySub.size) {
        const tr = await db
          .from("content_translations")
          .select("followup_sample_id, body")
          .eq("part", "followup_sample")
          .eq("language", language)
          .in("followup_sample_id", [...commonBySub.values()].map((f) => f.id));
        if (tr.error) fail("content_translations lookup", tr.error);
        for (const t of tr.data) if (t.followup_sample_id !== null) translated.set(t.followup_sample_id, t.body);
      }

      const asked = new Set(questions.data.map((q) => q.answer_id));
      const result: FollowupAnswerContext[] = mine.map((a) => {
        const common = commonBySub.get(a.subquestion_id);
        return {
          answerId: a.id,
          bundle: a.subquestions.bundle,
          passage: a.subquestions.questions.passage,
          subquestionPrompt: a.subquestions.prompt,
          sentences: sentences.data
            .filter((s) => s.answer_id === a.id)
            .map((s) => ({ id: s.id, position: s.position, body: s.body, isHumanPart: s.is_human_part })),
          aiReplies: turns.data.filter((t) => t.answer_id === a.id && t.reply !== null).map((t) => t.reply!),
          hasQuestion: asked.has(a.id),
          common: common ? { sampleId: common.id, kind: common.kind, body: translated.get(common.id) ?? common.body } : null,
        };
      });
      const rules = (exam.data.rulebooks as unknown as { rules: Record<Bundle, BundleRules> }).rules;
      return { rules, answers: result };
    },

    async markHumanParts(rows) {
      // 비어 있는 칸만 적는다 (한 번 적히면 고정, DB도 막는다). 같은 순간 다른 요청이 먼저 적었으면 그 값이 남는다.
      for (const value of [true, false]) {
        const sentenceIds = rows.filter((r) => r.isHumanPart === value).map((r) => r.sentenceId);
        if (!sentenceIds.length) continue;
        const { error } = await db.from("sentences").update({ is_human_part: value }).in("id", sentenceIds).is("is_human_part", null);
        if (error) fail("sentences update", error);
      }
      const { data, error } = await db.from("sentences").select("id, is_human_part").in("id", rows.map((r) => r.sentenceId));
      if (error) fail("sentences lookup", error);
      return new Map(data.filter((s) => s.is_human_part !== null).map((s) => [s.id, s.is_human_part!]));
    },

    async insertQuestion(row) {
      // 10분이 이미 시작됐으면 넣지 않는다: 서버가 여럿이면 다른 서버의 준비가 먼저 끝나 10분을 시작했을 수 있고,
      // 그 뒤에 질문이 늘면 학생이 보던 확인 질문이 도중에 바뀐다. 확인과 넣기 사이의 틈은 DB 규칙(followup_questions_stage,
      // 마이그레이션 20261120013019)이 막는다. 그때 나는 오류도 "다른 서버가 먼저 끝냄"으로 본다.
      const { data: started, error: readError } = await db
        .from("answers")
        .select("attempts!inner (followup_started_at)")
        .eq("id", row.answerId)
        .single();
      if (readError) fail("answers read", readError);
      if (started.attempts.followup_started_at !== null) return "duplicate";
      const { error } = await db.from("followup_questions").insert({
        answer_id: row.answerId,
        kind: row.kind,
        body: row.body,
        sentence_id: row.sentenceId,
        sample_id: row.sampleId,
      });
      if (!error) return "ok";
      if (isUniqueViolation(error)) return "duplicate";
      if (isFollowupQuestionRefused(error)) return "duplicate";
      fail("followup_questions insert", error);
    },

    async startFollowup(attemptId) {
      // 서버 시각으로 적는다. DB의 마감 검사(확인 질문 시작 + 10분 + 15초)는 DB 시각이라 둘 사이 시계 차이만큼 어긋날 수 있다(보통 1초 안).
      const { error } = await db
        .from("attempts")
        .update({ followup_started_at: new Date().toISOString() })
        .eq("id", attemptId)
        .eq("status", "followup")
        .is("followup_started_at", null);
      if (error) fail("attempts update", error);
    },
  };
}

export function createFollowupWriteRepo(db: Db): FollowupWriteRepo {
  return {
    async findFollowupAnswer(attemptId, subquestionId) {
      const { data, error } = await db
        .from("answers")
        .select("id, followup_questions (id)")
        .eq("attempt_id", attemptId)
        .eq("subquestion_id", subquestionId)
        .maybeSingle();
      if (error) fail("answers lookup", error);
      if (!data) return null;
      return { answerId: data.id, hasQuestion: data.followup_questions !== null, latestBody: await latestBody(db, data.id, true) };
    },

    async insertFollowupRevision(answerId, body, pasted) {
      const { error } = await db.from("answer_revisions").insert({ answer_id: answerId, is_followup: true, body, pasted });
      if (!error) return "ok";
      if (isPastDeadline(error)) return "past_deadline";
      if (isWrongStage(error)) return "wrong_stage";
      fail("answer_revisions insert", error);
    },
  };
}
