import "server-only";

import type { AttemptStatus, ExamLanguage, ExamStatus } from "../../db-enums";
import { isPositiveInt } from "../../ids";
import { extensionTotalSeconds } from "../../rules";
import { must } from "../../supabase/must";
import { cluesOpen, confidenceFromSessions } from "../confidence-core";
import type { DirectAskReason } from "../direct-ask-core";
import { splitAvailable, splitRow } from "../highlights-core";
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
  /** 나눠 채점 비교 배정. null이면 배정 안 함 (화면은 하이라이트 켬). */
  highlightsOn: boolean | null;
  /** 신호 개수 (확인 답 일치 네 칸·거절·신고). 채점할 수 있는 응시에서 확신 "전"을 적기 전에는 null (단서라서 보내지 않는다, confidence-core). */
  signals: RosterSignals | null;
  /** 직접 물어볼 학생으로 체크한 이유. */
  directAsks: DirectAskReason[];
  /** 시간 연장 합(초)과 넣은 줄 (넣은 순서). 바로잡은 음수 줄도 들어 있다. */
  extensionTotal: number;
  extensions: { seconds: number; reason: string }[];
};

export type ExamRoster = { exam: { id: number; title: string; status: ExamStatus; examCode: string }; attempts: RosterRow[]; canSplit: boolean };

const ROSTER_SELECT =
  "id, pseudonym, status, language, highlights_on, highlights_excluded_at, direct_asks (reason), time_extensions (id, seconds, reason), work_sessions (stage, confidence_before, confidence_after), answers (id, scores (id), ai_turns (outcome, ai_refusal_reports (ai_turn_id)), followup_questions (followup_verdicts (id, verdict)))" as const;

/**
 * 시험 하나의 응시자 목록 (가명, FRD 9절 "학생 목록"). 신호로는 정렬하지 않는다. 가명 순으로 둔다: 가명은 난수라서,
 * 응시 번호 순(들어온 순서)과 달리 누가 먼저 들어왔는지로 학생을 짐작할 수 없다. 안 보이는 시험이면 null.
 */
export async function getExamRoster(professor: Professor, examId: number): Promise<ExamRoster | null> {
  if (!isPositiveInt(examId)) return null;
  const db = professor.client;
  const row = must(await db.from("exams").select("id, title, status, exam_code").eq("id", examId).maybeSingle());
  if (!row) return null;
  const exam = { id: row.id, title: row.title, status: row.status, examCode: row.exam_code };
  const attempts = must(await db.from("attempts").select(ROSTER_SELECT).eq("exam_id", examId).order("pseudonym"));
  return {
    exam,
    canSplit: splitAvailable(exam.status, attempts.map(splitRow)),
    attempts: attempts.map((a) => toRosterRow(exam.status, a)),
  };
}

type RosterAttempt = {
  id: number;
  pseudonym: string;
  status: AttemptStatus;
  language: ExamLanguage | null;
  highlights_on: boolean | null;
  direct_asks: { reason: string }[];
  time_extensions: { id: number; seconds: number; reason: string }[];
  work_sessions: Parameters<typeof confidenceFromSessions>[0];
  answers: {
    scores: unknown[];
    ai_turns: { outcome: string; ai_refusal_reports: unknown }[];
    followup_questions: { followup_verdicts: { id: number; verdict: string }[] } | null;
  }[];
};

function toRosterRow(examStatus: ExamStatus, a: RosterAttempt): RosterRow {
  return {
    attemptId: a.id,
    pseudonym: a.pseudonym,
    status: a.status,
    language: a.language,
    answers: a.answers.length,
    scored: a.answers.filter((x) => x.scores.length > 0).length,
    highlightsOn: a.highlights_on,
    signals: cluesOpen(examStatus, a.status, confidenceFromSessions(a.work_sessions))
      ? rosterSignals({
          followups: a.answers.flatMap((w) => (w.followup_questions ? [{ verdicts: verdictRows(w.followup_questions.followup_verdicts) }] : [])),
          turns: a.answers.flatMap((w) => w.ai_turns.map((t) => ({ outcome: t.outcome, reported: t.ai_refusal_reports !== null }))),
        })
      : null,
    directAsks: a.direct_asks.map((d) => d.reason as DirectAskReason),
    extensionTotal: extensionTotalSeconds(a.time_extensions.map((x) => x.seconds)),
    extensions: [...a.time_extensions].sort((x, y) => x.id - y.id).map((x) => ({ seconds: x.seconds, reason: x.reason })),
  };
}
