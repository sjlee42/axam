// exam-core의 ExamRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것. 클라이언트는 받아서 쓴다.
// 학생 화면용 코드가 읽는 표만 읽는다: 문항·소문항·문항 번역·규칙표, 자기 응시의 attempts·answers·answer_revisions·ai_turns·followup_rounds(·낸 표시),
// sentences의 글 칸(확인 질문이 인용한 문장), materials의 이름·형식 칸, 자기 답안 칸의 answer_locks.
// 창 벗어남 기록(away_events)은 쓰기만 한다 (createAwayRepo).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { BundleRules, PageRef } from "../exam-ai/judge";
import type { Database } from "../supabase/database.types";
import type { Bundle } from "../db-enums";
import { isAwayEventRefused, isPastDeadline, isSubquestionClosed, isUniqueViolation, isWrongStage } from "../db-errors";
import { foreignLanguagesFromDb } from "../languages";
import { materialTitle, materialUnit } from "./common";
import type { AwayRepo } from "./away-core";
import type { ExamContent, ExamRepo, TurnView } from "./exam-core";
import { latestRoundReplies, readRounds, submitRoundRow } from "./round-db";
import { NOT_SEQUENTIAL, type LockOutcome, type SequenceGate } from "./sequential";
import type { SubmitRepo } from "./submit-core";

type Db = SupabaseClient<Database>;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

/** 그 답안 칸의 가장 최근 줄 (isFollowup이면 확인 답변). 없으면 null. */
export async function latestBody(db: Db, answerId: number, isFollowup = false): Promise<string | null> {
  const { data, error } = await db
    .from("answer_revisions")
    .select("body")
    .eq("answer_id", answerId)
    .eq("is_followup", isFollowup)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) fail("answer_revisions lookup", error);
  return data?.body ?? null;
}

/**
 * 이 응시의 순서 상태. 순서대로 풀기 시험이면 지금 열린 소문항을 DB 함수 current_subquestion으로 읽는다
 * (저장·AI 대화 줄 트리거와 같은 함수). 꺼진 시험은 함수를 부르지 않는다.
 */
export async function loadSequenceGate(db: Db, attemptId: number, examId: number): Promise<SequenceGate> {
  const { data, error } = await db.from("exams").select("sequential_subquestions").eq("id", examId).single();
  if (error) fail("exams sequential lookup", error);
  if (!data.sequential_subquestions) return NOT_SEQUENTIAL;
  const current = await db.rpc("current_subquestion", { p_attempt_id: attemptId });
  if (current.error) fail("current_subquestion", current.error);
  // 다 냈으면 함수가 null을 돌려준다 (생성된 타입은 number지만 실제로는 null이 온다)
  return { sequential: true, currentSubquestionId: typeof current.data === "number" ? current.data : null };
}

const LOCK_OUTCOMES: readonly string[] = ["locked", "last", "already"] satisfies LockOutcome[];

export function createExamRepo(db: Db): ExamRepo {
  return {
    async offeredLanguages(examId) {
      const { data, error } = await db.from("exams").select("foreign_languages").eq("id", examId).single();
      if (error) fail("exams languages lookup", error);
      return foreignLanguagesFromDb(data.foreign_languages);
    },

    async setLanguage(attemptId, language) {
      const { data, error } = await db
        .from("attempts")
        .update({ language })
        .eq("id", attemptId)
        .is("language", null)
        .select("id");
      if (error) fail("attempts language update", error);
      return data.length === 1;
    },

    async ensureAnswers(attemptId, examId) {
      const { data: subs, error } = await db
        .from("subquestions")
        .select("id, questions!inner (exam_id)")
        .eq("questions.exam_id", examId);
      if (error) fail("subquestions lookup", error);
      if (subs.length === 0) return;
      const { error: upsertError } = await db
        .from("answers")
        .upsert(
          subs.map((s) => ({ attempt_id: attemptId, subquestion_id: s.id })),
          { onConflict: "attempt_id,subquestion_id", ignoreDuplicates: true },
        );
      if (upsertError) fail("answers insert", upsertError);
    },

    async changeStatus(attemptId, from, to) {
      const { data, error } = await db.rpc("change_attempt_status", {
        p_attempt_id: attemptId,
        p_from: from,
        p_to: to,
        p_actor: "student",
      });
      if (error) fail("change_attempt_status", error);
      return data === true;
    },

    async findAnswer(attemptId, subquestionId) {
      const { data, error } = await db
        .from("answers")
        .select("id")
        .eq("attempt_id", attemptId)
        .eq("subquestion_id", subquestionId)
        .maybeSingle();
      if (error) fail("answers lookup", error);
      if (!data) return null;
      return { answerId: data.id, latestBody: await latestBody(db, data.id) };
    },

    sequenceGate: (attemptId, examId) => loadSequenceGate(db, attemptId, examId),

    async insertRevision(answerId, body, pasted) {
      const { error } = await db.from("answer_revisions").insert({ answer_id: answerId, body, pasted });
      if (!error) return "ok";
      if (isSubquestionClosed(error)) return "subquestion_closed";
      if (isPastDeadline(error)) return "past_deadline";
      if (isWrongStage(error)) return "wrong_stage";
      fail("answer_revisions insert", error);
    },

    async lockSubquestion(attemptId, subquestionId) {
      const { data, error } = await db.rpc("submit_subquestion", { p_attempt_id: attemptId, p_subquestion_id: subquestionId });
      if (error) {
        if (isSubquestionClosed(error)) return "subquestion_closed";
        if (isPastDeadline(error)) return "past_deadline";
        if (isWrongStage(error)) return "wrong_stage";
        fail("submit_subquestion", error);
      }
      if (!LOCK_OUTCOMES.includes(data)) throw new Error(`submit_subquestion returned ${data}`);
      return data as LockOutcome;
    },

    async loadExamContent(examId, attemptId) {
      const [exam, questions, answers, materials, gate] = await Promise.all([
        db.from("exams").select("duration_minutes, foreign_languages, rulebooks (rules)").eq("id", examId).single(),
        db
          .from("questions")
          .select("id, position, passage, subquestions (id, position, prompt, char_limit, bundle, ai_question_limit)")
          .eq("exam_id", examId),
        db.from("answers").select("id, subquestion_id").eq("attempt_id", attemptId),
        // 강의자료는 이름과 형식만 (인용 쪽·절 표시용). 파일 경로·쪽 글자는 읽지 않는다.
        db.from("materials").select("id, file_name, source_type").eq("exam_id", examId),
        loadSequenceGate(db, attemptId, examId),
      ]);
      if (exam.error) fail("exams lookup", exam.error);
      if (materials.error) fail("materials lookup", materials.error);
      if (questions.error) fail("questions lookup", questions.error);
      if (answers.error) fail("answers lookup", answers.error);

      const questionIds = questions.data.map((q) => q.id);
      const subquestionIds = questions.data.flatMap((q) => q.subquestions.map((s) => s.id));
      const answerIds = answers.data.map((a) => a.id);

      const [translations, turns, bodies, followups, locks] = await Promise.all([
        db
          .from("content_translations")
          .select("question_id, subquestion_id, part, language, body")
          .in("part", ["passage", "prompt", "scope_guide"])
          .or(`question_id.in.(${questionIds.join(",") || 0}),subquestion_id.in.(${subquestionIds.join(",") || 0})`),
        answerIds.length
          ? db
              .from("ai_turns")
              .select("id, answer_id, question, outcome, reply, cited_pages, ai_refusal_reports (ai_turn_id)")
              .in("answer_id", answerIds)
              .order("id")
          : Promise.resolve({ data: [], error: null }),
        Promise.all(answerIds.map((id) => latestBody(db, id))),
        // 확인 질문 회차와 인용한 답안 문장의 글 (같은 답안 칸의 문장만 인용된다: DB가 막는다)
        readRounds(db, attemptId),
        gate.sequential && answerIds.length
          ? db.from("answer_locks").select("answer_id").in("answer_id", answerIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (locks.error) fail("answer_locks lookup", locks.error);
      const lockedAnswers = new Set((locks.data ?? []).map((l) => l.answer_id));
      if (translations.error) fail("content_translations lookup", translations.error);
      if (turns.error) fail("ai_turns lookup", turns.error);
      // 학생에게는 지금 열린 회차(가장 최근, 내지 않은 것)의 질문·인용 문장·답만 보낸다 (exam-core buildFollowup)
      const open = followups.at(-1);
      const [quote, replies] = await Promise.all([
        open?.sentenceId && !open.submitted ? db.from("sentences").select("body").eq("id", open.sentenceId).eq("answer_id", open.answerId).maybeSingle() : null,
        open && !open.submitted ? latestRoundReplies(db, [open.id]) : new Map<number, string>(),
      ]);
      if (quote?.error) fail("sentences lookup", quote.error);
      const subOfAnswer = new Map(answers.data.map((a) => [a.id, a.subquestion_id]));

      const tr = (part: string, key: "question_id" | "subquestion_id", id: number) => {
        const out: ExamContent["questions"][number]["passageTr"] = {};
        for (const t of translations.data) {
          if (t.part === part && t[key] === id && t.language !== "ko") out[t.language] = t.body;
        }
        return out;
      };

      const turnsByAnswer = new Map<number, TurnView[]>();
      for (const t of turns.data ?? []) {
        const list = turnsByAnswer.get(t.answer_id) ?? [];
        list.push({
          turnNo: list.length + 1,
          question: t.question,
          outcome: t.outcome as TurnView["outcome"],
          reply: t.reply,
          citedPages: t.cited_pages as PageRef[],
          reported: t.ai_refusal_reports !== null,
        });
        turnsByAnswer.set(t.answer_id, list);
      }

      const rules = (exam.data.rulebooks as unknown as { rules: Record<Bundle, BundleRules> }).rules;

      return {
        durationMinutes: exam.data.duration_minutes,
        foreignLanguages: foreignLanguagesFromDb(exam.data.foreign_languages),
        rules,
        gate,
        questions: questions.data.map((q) => ({
          id: q.id,
          position: q.position,
          passage: q.passage,
          passageTr: tr("passage", "question_id", q.id),
          subquestions: q.subquestions.map((s) => ({
            id: s.id,
            position: s.position,
            prompt: s.prompt,
            promptTr: tr("prompt", "subquestion_id", s.id),
            scopeGuideTr: tr("scope_guide", "subquestion_id", s.id),
            charLimit: s.char_limit,
            bundle: s.bundle,
            aiQuestionLimit: s.ai_question_limit,
          })),
        })),
        answers: answers.data.map((a, i) => ({
          subquestionId: a.subquestion_id,
          latestBody: bodies[i],
          turns: turnsByAnswer.get(a.id) ?? [],
          locked: lockedAnswers.has(a.id),
        })),
        materials: materials.data.map((m) => ({ id: m.id, title: materialTitle(m.file_name), unit: materialUnit(m.source_type) })),
        followupRounds: followups.map((f) => {
          const isOpen = f === open && !f.submitted;
          return {
            round: f.round,
            subquestionId: subOfAnswer.get(f.answerId)!,
            question: isOpen ? f.body : "",
            quote: isOpen ? (quote?.data?.body ?? null) : null,
            latestBody: isOpen ? (replies.get(f.id) ?? null) : null,
            createdAt: f.createdAt,
            submitted: f.submitted,
          };
        }),
      };
    },
  };
}

export function createSubmitRepo(db: Db): SubmitRepo {
  return {
    async changeStatus(attemptId, from, to, actor) {
      const { data, error } = await db.rpc("change_attempt_status", {
        p_attempt_id: attemptId,
        p_from: from,
        p_to: to,
        p_actor: actor,
      });
      if (error) fail("change_attempt_status", error);
      return data === true;
    },

    async hasAnswerSentences(attemptId, isFollowup) {
      const { data, error } = await db
        .from("sentences")
        .select("id, answers!inner (attempt_id)")
        .eq("answers.attempt_id", attemptId)
        .eq("is_followup", isFollowup)
        .limit(1);
      if (error) fail("sentences lookup", error);
      return data.length > 0;
    },

    async latestBodies(attemptId, isFollowup) {
      if (isFollowup) {
        // 회차가 있으면 회차마다 (회차 순). 없으면 예전 응시라 칸마다.
        const rounds = await readRounds(db, attemptId);
        if (rounds.length > 0) {
          const replies = await latestRoundReplies(db, rounds.map((r) => r.id));
          return rounds.map((r) => ({ answerId: r.answerId, roundId: r.id, body: replies.get(r.id) ?? null }));
        }
      }
      const { data, error } = await db.from("answers").select("id").eq("attempt_id", attemptId).order("id");
      if (error) fail("answers lookup", error);
      return Promise.all(data.map(async (a) => ({ answerId: a.id, roundId: null, body: await latestBody(db, a.id, isFollowup) })));
    },

    async insertSentences(rows) {
      const { error } = await db.from("sentences").insert(
        rows.map((r) => ({ answer_id: r.answerId, is_followup: r.isFollowup, followup_round_id: r.roundId, position: r.position, body: r.body })),
      );
      if (!error) return "ok";
      if (isUniqueViolation(error)) return "duplicate";
      fail("sentences insert", error);
    },

    async followupRounds(attemptId) {
      return (await readRounds(db, attemptId)).map((r) => ({ id: r.id, round: r.round, createdAt: r.createdAt, submitted: r.submitted }));
    },

    submitRound: (roundId) => submitRoundRow(db, roundId),
  };
}

export function createAwayRepo(db: Db): AwayRepo {
  return {
    async insertAwayEvent(row) {
      const { error } = await db.from("away_events").insert({
        attempt_id: row.attemptId,
        kind: row.kind,
        stage: row.stage,
        subquestion_id: row.subquestionId,
        followup_round: row.followupRound,
      });
      if (!error) return "ok";
      if (isWrongStage(error)) return "wrong_stage";
      if (isAwayEventRefused(error)) return "refused";
      fail("away_events insert", error);
    },
  };
}
