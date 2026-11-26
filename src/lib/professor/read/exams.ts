import "server-only";

import type { AttemptStatus, ExamLanguage, ExamStatus } from "../../db-enums";
import { isPositiveInt } from "../../ids";
import { extensionTotalSeconds } from "../../rules";
import { must } from "../../supabase/must";
import type { DirectAskReason } from "../direct-ask-core";
import { afterExamPending } from "../after-exam-run-core";
import { pendingCount, readyRow } from "../grading-core";
import { rosterSignals, verdictRows, type RosterSignals } from "../signals-core";
import type { Professor } from "./auth";

// 시험 목록과 시험 하나의 응시자 목록 (교수의 로그인 정보로 읽는다, auth.ts 머리말).

/** hasAttemptRecords: 시작한 응시가 있음 (지울 수 없다, exam-delete-core). */
export type ExamSummary = { id: number; title: string; status: ExamStatus; examCode: string; createdAt: string; hasAttemptRecords: boolean };

/** 자기 시험 목록 (새 시험이 위). RLS가 자기 시험만 보여 주지만, 교수 번호로도 거른다. 시작한 응시는 시험마다 하나만 본다. */
export async function listMyExams(professor: Professor): Promise<ExamSummary[]> {
  const data = must(
    await professor.client
      .from("exams")
      .select("id, title, status, exam_code, created_at, attempts (started_at)")
      .eq("professor_id", professor.professorId)
      .not("attempts.started_at", "is", null)
      .limit(1, { referencedTable: "attempts" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
  );
  return data.map((e) => ({
    id: e.id,
    title: e.title,
    status: e.status,
    examCode: e.exam_code,
    createdAt: e.created_at,
    hasAttemptRecords: e.attempts.length > 0,
  }));
}

export type RosterRow = {
  attemptId: number;
  pseudonym: string;
  status: AttemptStatus;
  language: ExamLanguage | null;
  scored: number;
  answers: number;
  /** 신호 개수 (확인 답 일치 네 칸·거절·신고). */
  signals: RosterSignals;
  /** 직접 물어볼 학생으로 체크한 이유. */
  directAsks: DirectAskReason[];
  /** 기록 (점수에 넣지 않는다): 응시 중 붙여넣은 저장 수, 창을 벗어난 횟수(응시 중·확인 질문 중). */
  pastes: number;
  away: number;
  /** 시간 연장 합(초)과 넣은 줄 (넣은 순서). 바로잡은 음수 줄도 들어 있다. */
  extensionTotal: number;
  extensions: { seconds: number; reason: string }[];
};

/**
 * afterExamPending: 하이라이트나 확인 답 일치가 아직 빠진 끝난 응시 수 ([하이라이트 만들기], after-exam-run-core).
 * highlightsPending: 하이라이트가 준비 안 된 완료 응시 수 (grading-core pendingCount). 0이 아니면 답안지에서 채점을 시작하지 않는다.
 */
export type ExamRoster = {
  exam: { id: number; title: string; status: ExamStatus; examCode: string };
  attempts: RosterRow[];
  afterExamPending: number;
  highlightsPending: number;
};

const ROSTER_SELECT =
  "id, pseudonym, status, language, highlights_excluded_at, direct_asks (reason), time_extensions (id, seconds, reason), answers (id, scores (id), highlight_runs (answer_id), ai_turns (outcome, ai_refusal_reports (ai_turn_id)), followup_questions (followup_verdicts (id, verdict)), followup_rounds!followup_rounds_answer_id_attempt_id_fkey (id), answer_revisions (id)), followup_attempt_verdicts (id, verdict), away_events (id)" as const;

/**
 * 시험 하나의 응시자 목록 (가명). 신호로는 정렬하지 않는다. 가명 순으로 둔다: 가명은 난수라서,
 * 응시 번호 순(들어온 순서)과 달리 누가 먼저 들어왔는지로 학생을 짐작할 수 없다. 안 보이는 시험이면 null.
 */
export async function getExamRoster(professor: Professor, examId: number): Promise<ExamRoster | null> {
  if (!isPositiveInt(examId)) return null;
  const db = professor.client;
  const row = must(await db.from("exams").select("id, title, status, exam_code").eq("id", examId).maybeSingle());
  if (!row) return null;
  const exam = { id: row.id, title: row.title, status: row.status, examCode: row.exam_code };
  // 수정본은 붙여넣은 응시 중 줄만, 창 벗어남은 나감 줄만 받는다 (위 줄을 거르는 것이 아니라 끼운 줄만 거른다).
  const attempts = must(
    await db
      .from("attempts")
      .select(ROSTER_SELECT)
      .eq("exam_id", examId)
      .eq("answers.answer_revisions.pasted", true)
      .eq("answers.answer_revisions.is_followup", false)
      .eq("away_events.kind", "leave")
      .order("pseudonym"),
  );
  return {
    exam,
    afterExamPending: afterExamPending(attempts.map(pendingRow)),
    highlightsPending: pendingCount(attempts.map(readyRow)),
    attempts: attempts.map(toRosterRow),
  };
}

type RosterAttempt = {
  id: number;
  pseudonym: string;
  status: AttemptStatus;
  language: ExamLanguage | null;
  highlights_excluded_at: string | null;
  direct_asks: { reason: string }[];
  time_extensions: { id: number; seconds: number; reason: string }[];
  /** 회차 응시(시험 전체 3회)의 판정 줄. 예전 응시면 비어 있다. */
  followup_attempt_verdicts: { id: number; verdict: string }[];
  /** 나감 줄만 (위 select의 거르기). */
  away_events: { id: number }[];
  answers: {
    scores: unknown[];
    highlight_runs: unknown;
    ai_turns: { outcome: string; ai_refusal_reports: unknown }[];
    followup_questions: { followup_verdicts: { id: number; verdict: string }[] } | null;
    /** 이 칸을 인용한 확인 질문 회차. 하나라도 있으면 회차 응시다. */
    followup_rounds: { id: number }[];
    /** 붙여넣은 응시 중 수정본만 (위 select의 거르기). */
    answer_revisions: { id: number }[];
  }[];
};

const hasRounds = (a: RosterAttempt) => a.answers.some((w) => w.followup_rounds.length > 0);

/** 하이라이트는 답안 칸과 1:1이라 줄 하나 또는 null로 온다 (grading-core readyRow와 같은 판단). */
const made = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined);

function pendingRow(a: RosterAttempt) {
  return {
    completed: a.status === "completed",
    excluded: a.highlights_excluded_at !== null,
    unjudgedRounds: hasRounds(a) && a.followup_attempt_verdicts.length === 0,
    answers: a.answers.map((w) => ({
      highlighted: made(w.highlight_runs),
      unjudgedQuestion: w.followup_questions !== null && w.followup_questions.followup_verdicts.length === 0,
    })),
  };
}

function toRosterRow(a: RosterAttempt): RosterRow {
  return {
    attemptId: a.id,
    pseudonym: a.pseudonym,
    status: a.status,
    language: a.language,
    answers: a.answers.length,
    scored: a.answers.filter((x) => x.scores.length > 0).length,
    signals: rosterSignals({
      followups: a.answers.flatMap((w) => (w.followup_questions ? [{ verdicts: verdictRows(w.followup_questions.followup_verdicts) }] : [])),
      rounds: hasRounds(a) ? verdictRows(a.followup_attempt_verdicts) : null,
      turns: a.answers.flatMap((w) => w.ai_turns.map((t) => ({ outcome: t.outcome, reported: t.ai_refusal_reports !== null }))),
    }),
    directAsks: a.direct_asks.map((d) => d.reason as DirectAskReason),
    pastes: a.answers.reduce((n, w) => n + w.answer_revisions.length, 0),
    away: a.away_events.length,
    extensionTotal: extensionTotalSeconds(a.time_extensions.map((x) => x.seconds)),
    extensions: [...a.time_extensions].sort((x, y) => x.id - y.id).map((x) => ({ seconds: x.seconds, reason: x.reason })),
  };
}
