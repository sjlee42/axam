import "server-only";

import { createAdminClient } from "../../supabase/admin";
import { isPositiveInt } from "../../ids";
import { confidenceRow, recordConfidenceCore, type ConfidenceRepo, type ConfidenceResult } from "../confidence-core";
import { markDirectAskCore, writeDirectAskResultCore, type DirectAskRepo, type DirectAskResult } from "../direct-ask-core";
import { readyRow, saveScoreCore, startGradingCore, type GradingRepo, type GradingWriteResult } from "../grading-core";
import { requireProfessor, type Professor } from "../read/auth";
import { sumPoints } from "../sheet-core";
import { endedAtNotBefore, UNIQUE_VIOLATION } from "./shared";
import { must } from "../../supabase/must";

// 답안지 채점: 점수·채점 시간(grading-core), 확신 전·후(confidence-core), 직접 물어보기(direct-ask-core), 점수 CSV의 실명.
// 쓰기 순서는 shared.ts 머리말.

/** 점수 넣기 (넣을 때마다 한 줄, 가장 최근 줄이 지금 점수). workSessionId를 주면 그 응시의 점수가 다 찼을 때 채점 시간을 끝낸다. */
export async function saveScore(input: { answerId: number; points: number; memo: string; workSessionId?: number }): Promise<GradingWriteResult> {
  return saveScoreCore(input, gradingRepo(await requireProfessor()));
}

/** 답안지를 열었을 때 채점 시간 시작 (FRD 9절 "시간 기록"). 채점할 수 없는 응시이거나 하이라이트가 다 준비되기 전이면 열지 않는다. */
export async function startGrading(input: { attemptId: number }): Promise<{ ok: true; workSessionId: number } | Extract<GradingWriteResult, { ok: false }>> {
  return startGradingCore(input, gradingRepo(await requireProfessor()));
}

/** 확신 전·후 적기 (confidence-core). */
export async function recordConfidence(input: { attemptId: unknown; phase: unknown; value: unknown }): Promise<ConfidenceResult> {
  return recordConfidenceCore(input, confidenceRepo(await requireProfessor()));
}

/** 직접 물어볼 학생 체크 (direct-ask-core). 한 번 적으면 풀 수 없다. */
export async function markDirectAsk(input: { attemptId: unknown; reason: unknown }): Promise<DirectAskResult> {
  return markDirectAskCore(input, directAskRepo(await requireProfessor()));
}

/** 직접 물어본 결과 한 줄 (한 번만). */
export async function writeDirectAskResult(input: { attemptId: unknown; reason: unknown; result: unknown }): Promise<DirectAskResult> {
  return writeDirectAskResultCore(input, directAskRepo(await requireProfessor()));
}

/**
 * 점수 CSV의 학번·이름 (FRD 11절: 교수는 채점 완료 뒤 점수 CSV에서 학번·이름을 본다).
 * 교수의 로그인 정보로 자기 시험이고 채점 완료인지 먼저 보고, 그때만 서버 열쇠로 실명 대응표를 읽는다. 아니면 null.
 * 실명을 내보내는 곳이라 RLS에 더해 주인 조건(professor_id)을 한 번 더 건다. 응시 번호 → 학번·이름.
 */
export async function identitiesForScoresCsv(professor: Professor, examId: number): Promise<Map<number, { studentNo: string; name: string }> | null> {
  if (!isPositiveInt(examId)) return null;
  const exam = must(await professor.client.from("exams").select("status").eq("id", examId).eq("professor_id", professor.professorId).maybeSingle());
  if (!exam || exam.status !== "graded") return null;
  const rows = must(await createAdminClient().from("attempt_identities").select("attempt_id, student_no, name").eq("exam_id", examId));
  return new Map(rows.map((r) => [r.attempt_id, { studentNo: r.student_no, name: r.name ?? "" }]));
}

/** 확인(find·all)은 교수의 로그인 정보로, 쓰기(insert·end)는 서버 열쇠로 (서버 규칙 4). */
function gradingRepo(professor: Professor): GradingRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAnswer(answerId) {
      const answer = must(
        await db
          .from("answers")
          .select("id, attempt_id, attempts!inner (exam_id, status, exams!inner (status)), subquestions!inner (rubric_items (points))")
          .eq("id", answerId)
          .maybeSingle(),
      );
      if (!answer) return null;
      return {
        answerId: answer.id,
        attemptId: answer.attempt_id,
        examId: answer.attempts.exam_id,
        examStatus: answer.attempts.exams.status,
        attemptStatus: answer.attempts.status,
        maxPoints: sumPoints(answer.subquestions.rubric_items.map((r) => Number(r.points))),
      };
    },
    async insertScore(row) {
      const { error } = await admin.from("scores").insert({ answer_id: row.answerId, points: row.points, memo: row.memo });
      if (!error) return "ok";
      if (error.message.includes("score is not allowed")) return "conflict"; // DB 규칙 scores_stage (마이그레이션 20261120013019)
      throw error;
    },
    async allScored(attemptId) {
      const answers = must(await db.from("answers").select("id, scores (id)").eq("attempt_id", attemptId));
      return answers.length > 0 && answers.every((a) => a.scores.length > 0);
    },
    async findSession(sessionId) {
      const session = must(await db.from("work_sessions").select("attempt_id, ended_at").eq("id", sessionId).eq("stage", "grading").maybeSingle());
      if (!session || session.attempt_id === null) return null;
      return { attemptId: session.attempt_id, ended: session.ended_at !== null };
    },
    async endSession(sessionId) {
      // 한 번 적으면 고정(DB).
      const session = must(await admin.from("work_sessions").select("started_at").eq("id", sessionId).single());
      must(await admin.from("work_sessions").update({ ended_at: endedAtNotBefore(session.started_at) }).eq("id", sessionId).is("ended_at", null));
    },
    async findAttempt(attemptId) {
      const attempt = must(await db.from("attempts").select("exam_id, status, exams!inner (status)").eq("id", attemptId).maybeSingle());
      return attempt ? { examId: attempt.exam_id, examStatus: attempt.exams.status, attemptStatus: attempt.status } : null;
    },
    async listReady(examId) {
      const rows = must(await db.from("attempts").select("status, highlights_excluded_at, answers (highlight_runs (answer_id))").eq("exam_id", examId));
      return rows.map(readyRow);
    },
    async insertSession(attemptId) {
      return must(await admin.from("work_sessions").insert({ attempt_id: attemptId, stage: "grading" }).select("id").single()).id;
    },
  };
}

/** 읽기는 교수의 로그인 정보로, 적기는 서버 열쇠로. 적을 때 비어 있는 칸에만 적어 두 요청이 겹쳐도 하나만 남는다. */
function confidenceRepo(professor: Professor): ConfidenceRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAttempt(attemptId) {
      const attempt = must(await db.from("attempts").select("status, exams!inner (status)").eq("id", attemptId).maybeSingle());
      return attempt ? { examStatus: attempt.exams.status, attemptStatus: attempt.status } : null;
    },
    async findConfidenceRow(attemptId) {
      const rows = must(await db.from("work_sessions").select("id, stage, confidence_before, confidence_after").eq("attempt_id", attemptId).eq("stage", "grading"));
      // 고르는 규칙은 읽기 화면과 같다 (confidence-core)
      const row = confidenceRow(rows);
      return row && row.confidence_before !== null ? { sessionId: row.id, before: row.confidence_before, after: row.confidence_after } : null;
    },
    async latestSession(attemptId) {
      const session = must(
        await db.from("work_sessions").select("id").eq("attempt_id", attemptId).eq("stage", "grading").order("id", { ascending: false }).limit(1).maybeSingle(),
      );
      return session?.id ?? null;
    },
    async setBefore(sessionId, value) {
      const { data, error } = await admin.from("work_sessions").update({ confidence_before: value }).eq("id", sessionId).is("confidence_before", null).select("id");
      // 같은 응시의 다른 줄에 먼저 적혔으면 응시마다 한 쌍 규칙(work_sessions_confidence_once_idx)이 막는다.
      if (error?.code === UNIQUE_VIOLATION) return false;
      if (error) throw error;
      return data.length === 1;
    },
    async setAfter(sessionId, value) {
      const updated = must(
        await admin
          .from("work_sessions")
          .update({ confidence_after: value })
          .eq("id", sessionId)
          .not("confidence_before", "is", null)
          .is("confidence_after", null)
          .select("id"),
      );
      return updated.length === 1;
    },
  };
}

/** 확인은 교수의 로그인 정보로, 적기는 서버 열쇠로. 같은 이유는 DB의 유일 규칙이, 결과 두 번 적기는 "비어 있을 때만"이 막는다. */
function directAskRepo(professor: Professor): DirectAskRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    findAttempt: async (attemptId) => must(await db.from("attempts").select("status, language").eq("id", attemptId).maybeSingle()),
    async insert(attemptId, reason) {
      const { error } = await admin.from("direct_asks").insert({ attempt_id: attemptId, reason });
      if (error?.code === UNIQUE_VIOLATION) return false;
      if (error) throw error;
      return true;
    },
    async setResult(attemptId, reason, result) {
      const updated = must(
        await admin
          .from("direct_asks")
          .update({ result, result_at: new Date().toISOString() })
          .eq("attempt_id", attemptId)
          .eq("reason", reason)
          .is("result", null)
          .select("id"),
      );
      return updated.length === 1;
    },
  };
}
