// followup-core의 FollowupRepo·FollowupWriteRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것.
// 확인 질문을 만들려고 서버가 읽는 것(교수가 골라 둔 공통 질문과 그 번역, 채점 기준, 문장의 사람의 몫 표시)은 브라우저로 보내지 않는다.
// 학생 화면에 나가는 것은 지금 회차의 질문(followup_rounds)과 인용한 문장의 글뿐이다 (exam-repo.ts).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { BundleRules } from "../exam-ai/judge";
import type { Bundle } from "../db-enums";
import { isPastDeadline, isUniqueViolation, isWrongStage } from "../db-errors";
import type { Database } from "../supabase/database.types";
import type { FollowupRepo, FollowupWriteRepo, RoundSubContext } from "./followup-core";
import { latestRoundReplies, readRounds, submitRoundRow } from "./round-db";

type Db = SupabaseClient<Database>;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

const ids = (xs: number[]) => (xs.length ? xs : [0]);

export function createFollowupRepo(db: Db): FollowupRepo {
  return {
    async loadRoundContext(attemptId, examId, language) {
      const [exam, answers, rounds] = await Promise.all([
        db.from("exams").select("rulebooks (rules)").eq("id", examId).single(),
        db
          .from("answers")
          .select("id, subquestion_id, subquestions!inner (position, prompt, bundle, questions!inner (exam_id, position, passage))")
          .eq("attempt_id", attemptId)
          .order("id"),
        readRounds(db, attemptId),
      ]);
      if (exam.error) fail("exams lookup", exam.error);
      if (answers.error) fail("answers lookup", answers.error);
      const mine = answers.data.filter((a) => a.subquestions.questions.exam_id === examId);
      const answerIds = mine.map((a) => a.id);
      const subIds = mine.map((a) => a.subquestion_id);

      const [sentences, turns, rubric, samples, replies] = await Promise.all([
        db
          .from("sentences")
          .select("id, answer_id, position, body, is_human_part")
          .in("answer_id", ids(answerIds))
          .eq("is_followup", false)
          .order("position"),
        db.from("ai_turns").select("answer_id, question, reply").in("answer_id", ids(answerIds)).eq("outcome", "answered").order("id"),
        db.from("rubric_items").select("subquestion_id, position, name, description").in("subquestion_id", ids(subIds)).order("position"),
        db.from("followup_samples").select("id, subquestion_id, kind, body").in("subquestion_id", ids(subIds)).eq("is_common", true).order("id"),
        latestRoundReplies(db, rounds.map((r) => r.id)),
      ]);
      if (sentences.error) fail("sentences lookup", sentences.error);
      if (turns.error) fail("ai_turns lookup", turns.error);
      if (rubric.error) fail("rubric_items lookup", rubric.error);
      if (samples.error) fail("followup_samples lookup", samples.error);

      // 공통 질문은 응시 언어 번역이 있으면 그 글 (생성 실패 때 쓰므로 [최종 완료] 때 미리 만들어 둔다)
      const translated = new Map<number, string>();
      if (language !== "ko" && samples.data.length) {
        const tr = await db
          .from("content_translations")
          .select("followup_sample_id, body")
          .eq("part", "followup_sample")
          .eq("language", language)
          .in("followup_sample_id", samples.data.map((f) => f.id));
        if (tr.error) fail("content_translations lookup", tr.error);
        for (const t of tr.data) if (t.followup_sample_id !== null) translated.set(t.followup_sample_id, t.body);
      }

      const subs: RoundSubContext[] = mine.map((a) => ({
        answerId: a.id,
        subquestionId: a.subquestion_id,
        questionPosition: a.subquestions.questions.position,
        position: a.subquestions.position,
        bundle: a.subquestions.bundle,
        passage: a.subquestions.questions.passage,
        prompt: a.subquestions.prompt,
        rubric: rubric.data.filter((r) => r.subquestion_id === a.subquestion_id).map((r) => ({ name: r.name, description: r.description })),
        sentences: sentences.data
          .filter((s) => s.answer_id === a.id)
          .map((s) => ({ id: s.id, position: s.position, body: s.body, isHumanPart: s.is_human_part })),
        aiTurns: turns.data.filter((t) => t.answer_id === a.id && t.reply !== null).map((t) => ({ question: t.question, reply: t.reply! })),
        commons: samples.data
          .filter((f) => f.subquestion_id === a.subquestion_id)
          .map((f) => ({ sampleId: f.id, kind: f.kind, body: translated.get(f.id) ?? f.body })),
      }));
      const rules = (exam.data.rulebooks as unknown as { rules: Record<Bundle, BundleRules> }).rules;
      return { rules, subs, rounds: rounds.map((r) => ({ ...r, reply: replies.get(r.id) ?? "" })) };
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

    async insertRound(row) {
      // 같은 회차는 한 줄이다 (unique (attempt_id, round)). 서버가 여럿이면 다른 서버가 먼저 넣었을 수 있다.
      // 1회차는 확인 질문 시작 전에만, k회차는 k-1회차를 낸 뒤에만 들어간다 (DB 규칙 followup_rounds_stage). 막히면 "다른 요청이 먼저 함"으로 본다.
      const { error } = await db.from("followup_rounds").insert({
        attempt_id: row.attemptId,
        round: row.round,
        answer_id: row.answerId,
        kind: row.kind,
        body: row.body,
        sentence_id: row.sentenceId,
        sample_id: row.sampleId,
      });
      if (!error) return "ok";
      if (isUniqueViolation(error) || isWrongStage(error)) return "duplicate";
      fail("followup_rounds insert", error);
    },

    submitRound: (roundId) => submitRoundRow(db, roundId),

    async startFollowup(attemptId) {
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
    async findRound(attemptId, round) {
      const rounds = await readRounds(db, attemptId);
      const r = rounds.find((x) => x.round === round);
      if (!r) return null;
      const replies = await latestRoundReplies(db, [r.id]);
      return {
        roundId: r.id,
        answerId: r.answerId,
        createdAt: r.createdAt,
        submitted: r.submitted,
        latest: rounds.every((x) => x.round <= round),
        latestBody: replies.get(r.id) ?? null,
      };
    },

    async insertFollowupRevision(answerId, roundId, body, pasted) {
      const { error } = await db.from("answer_revisions").insert({ answer_id: answerId, is_followup: true, followup_round_id: roundId, body, pasted });
      if (!error) return "ok";
      if (isPastDeadline(error)) return "past_deadline";
      if (isWrongStage(error)) return "wrong_stage";
      fail("answer_revisions insert", error);
    },

    submitRound: (roundId) => submitRoundRow(db, roundId),
  };
}
