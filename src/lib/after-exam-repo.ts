// after-exam-core의 AfterExamRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것. 클라이언트는 받아서 쓴다 (스크립트는 직접 만든다).
// 실명표(attempt_identities)는 읽지 않는다. AI에게 가는 것은 문항·답안 문장·확인 질문과 답변·시험 AI 답변뿐이다.
import type { AfterExamAttempt, AfterExamRepo } from "./after-exam-core";
import type { BundleRules } from "./exam-ai/judge";
import type { Bundle } from "./db-enums";
import { latestByKey } from "./latest";
import type { AdminDb } from "./supabase/admin-db";

type Db = AdminDb;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

const ids = (xs: number[]) => (xs.length ? xs : [0]);

export function createAfterExamRepo(db: Db): AfterExamRepo {
  return {
    async load(attemptId) {
      const attempt = await db.from("attempts").select("exam_id, status, language, exams!inner (rulebooks (rules))").eq("id", attemptId).maybeSingle();
      if (attempt.error) fail("attempts lookup", attempt.error);
      if (!attempt.data) return null;
      const examId = attempt.data.exam_id;

      const answers = await db
        .from("answers")
        .select("id, subquestion_id, subquestions!inner (position, prompt, bundle, questions!inner (exam_id, position, passage))")
        .eq("attempt_id", attemptId)
        .order("id");
      if (answers.error) fail("answers lookup", answers.error);
      const mine = answers.data.filter((a) => a.subquestions.questions.exam_id === examId);
      const answerIds = mine.map((a) => a.id);
      const subIds = mine.map((a) => a.subquestion_id);

      const [sentences, turns, rubric, questions, replies, runs, rounds, roundVerdicts] = await Promise.all([
        db.from("sentences").select("id, answer_id, position, body, is_human_part").in("answer_id", ids(answerIds)).eq("is_followup", false).order("position"),
        db.from("ai_turns").select("id, answer_id, reply").in("answer_id", ids(answerIds)).eq("outcome", "answered").order("id"),
        db.from("rubric_items").select("id, subquestion_id, position, name, description").in("subquestion_id", ids(subIds)).order("position"),
        db.from("followup_questions").select("id, answer_id, kind, body, sentence_id").in("answer_id", ids(answerIds)),
        db.from("answer_revisions").select("id, answer_id, followup_round_id, body").in("answer_id", ids(answerIds)).eq("is_followup", true),
        db.from("highlight_runs").select("answer_id").in("answer_id", ids(answerIds)),
        db.from("followup_rounds").select("id, round, answer_id, kind, body, sentence_id").eq("attempt_id", attemptId).order("round"),
        db.from("followup_attempt_verdicts").select("id").eq("attempt_id", attemptId).limit(1),
      ]);
      if (sentences.error) fail("sentences lookup", sentences.error);
      if (turns.error) fail("ai_turns lookup", turns.error);
      if (rubric.error) fail("rubric_items lookup", rubric.error);
      if (questions.error) fail("followup_questions lookup", questions.error);
      if (replies.error) fail("answer_revisions lookup", replies.error);
      if (runs.error) fail("highlight_runs lookup", runs.error);
      if (rounds.error) fail("followup_rounds lookup", rounds.error);
      if (roundVerdicts.error) fail("followup_attempt_verdicts lookup", roundVerdicts.error);

      const verdicts = await db.from("followup_verdicts").select("followup_question_id").in("followup_question_id", ids(questions.data.map((q) => q.id)));
      if (verdicts.error) fail("followup_verdicts lookup", verdicts.error);
      const judged = new Set(verdicts.data.map((v) => v.followup_question_id));
      const highlighted = new Set(runs.data.map((r) => r.answer_id));
      // 칸마다 가장 최근 확인 답 (id가 가장 큰 줄). 예전 응시의 줄만 (회차 줄은 회차마다 따로 고른다)
      const latestReply = latestByKey(
        replies.data.filter((r) => r.followup_round_id === null),
        (r) => r.answer_id,
      );
      const latestRoundReply = latestByKey(
        replies.data.filter((r) => r.followup_round_id !== null),
        (r) => r.followup_round_id!,
      );

      const result: AfterExamAttempt["answers"] = mine.map((a) => {
        const q = questions.data.find((x) => x.answer_id === a.id);
        return {
          answerId: a.id,
          questionPosition: a.subquestions.questions.position,
          position: a.subquestions.position,
          bundle: a.subquestions.bundle,
          passage: a.subquestions.questions.passage,
          subquestionPrompt: a.subquestions.prompt,
          sentences: sentences.data
            .filter((s) => s.answer_id === a.id)
            .map((s) => ({ id: s.id, position: s.position, body: s.body, isHumanPart: s.is_human_part })),
          aiReplies: turns.data.filter((t) => t.answer_id === a.id && t.reply !== null).map((t) => ({ turnId: t.id, reply: t.reply! })),
          rubric: rubric.data
            .filter((r) => r.subquestion_id === a.subquestion_id)
            .map((r) => ({ id: r.id, position: r.position, name: r.name, description: r.description })),
          highlighted: highlighted.has(a.id),
          question: q ? { id: q.id, kind: q.kind, body: q.body, quoteSentenceId: q.sentence_id, judged: judged.has(q.id) } : null,
          reply: latestReply.get(a.id)?.body ?? "",
        };
      });
      const rules = (attempt.data.exams.rulebooks as unknown as { rules: Record<Bundle, BundleRules> }).rules;
      return {
        examId,
        status: attempt.data.status,
        language: attempt.data.language,
        rules,
        answers: result,
        rounds: rounds.data.map((r) => ({
          round: r.round,
          answerId: r.answer_id,
          kind: r.kind,
          body: r.body,
          quoteSentenceId: r.sentence_id,
          reply: latestRoundReply.get(r.id)?.body ?? "",
        })),
        roundsJudged: roundVerdicts.data.length > 0,
      };
    },

    async insertVerdict(row) {
      const { error } = await db.from("followup_verdicts").insert({ followup_question_id: row.questionId, verdict: row.verdict, reason: row.reason });
      if (error) fail("followup_verdicts insert", error);
    },

    async insertAttemptVerdict(row) {
      const { error } = await db
        .from("followup_attempt_verdicts")
        .insert({ attempt_id: row.attemptId, verdict: row.verdict, reason: row.reason, mismatch_rounds: row.mismatchRounds });
      if (error) fail("followup_attempt_verdicts insert", error);
    },

    async markHumanParts(rows) {
      // 비어 있는 칸만 적는다 (한 번 적히면 고정, DB도 막는다). 같은 순간 다른 요청이 먼저 적었으면 그 값이 남는다.
      for (const value of [true, false]) {
        const sentenceIds = rows.filter((r) => r.isHumanPart === value).map((r) => r.sentenceId);
        if (!sentenceIds.length) continue;
        const { error } = await db.from("sentences").update({ is_human_part: value }).in("id", sentenceIds).is("is_human_part", null);
        if (error) fail("sentences update", error);
      }
    },

    async saveHighlights(answerId, rubric, copies) {
      const { error } = await db.rpc("save_answer_highlights", {
        p_answer_id: answerId,
        p_rubric: rubric.map((r) => ({ sentence_id: r.sentenceId, rubric_item_id: r.rubricItemId })),
        p_copies: copies.map((c) => ({ sentence_id: c.sentenceId, ai_turn_id: c.aiTurnId })),
      });
      if (error) fail("save_answer_highlights", error);
    },
  };
}
