import "server-only";

import type { AttemptStatus, ExamLanguage, ExamStatus } from "../../db-enums";
import type { MaterialUnit } from "../../exam-ai/materials";
import { isPositiveInt } from "../../ids";
import { isForeignLanguage } from "../../languages";
import { materialTitle, materialUnit } from "../../student/common";
import type { ProfessorClient } from "../../supabase/professor";
import { must } from "../../supabase/must";
import type { DirectAsk, DirectAskReason } from "../direct-ask-core";
import { attemptReady, pendingCount, readyRow } from "../grading-core";
import type { ProcessAwayEvent, ProcessRevision } from "../process-core";
import { buildSheetQuestions, sheetNeighbors, type SheetNeighbors, type SheetQuestion, type SheetSource } from "../sheet-core";
import type { VerdictTally } from "../signals-core";
import { loadClues, pageRefs, type RubricRef, type SheetClues, type SheetRounds } from "./answer-sheet-clues";
import { loadTranslation, type SheetTranslation } from "./answer-sheet-translation";
import type { Professor } from "./auth";

// 교수용 답안지 한 장. 단서는 answer-sheet-clues.ts, 외국어 응시의 번역은 answer-sheet-translation.ts.

export type AnswerSheet = {
  /** sequential: 소문항 순서대로 풀기 (작성 과정의 '열림'이 앞 소문항을 낸 때). */
  exam: { id: number; title: string; status: ExamStatus; sequential: boolean };
  /** translationCheckMissed: 외국어 학생이 번역 확인을 (일부라도) 못 받았다 (attempts.translation_check_missed_at). highlightsExcluded: 하이라이트 없이 채점하기로 뺀 응시. */
  attempt: {
    attemptId: number;
    pseudonym: string;
    status: AttemptStatus;
    language: ExamLanguage | null;
    translationCheckMissed: boolean;
    highlightsExcluded: boolean;
    /** 응시 시작 시각 (attempts.started_at). 교수 화면 시각을 '시작 후 n분'으로 적는 기준. 시작 안 했으면 null. */
    startedAt: string | null;
  };
  /**
   * 하이라이트 준비 (grading-core). pending: 그 시험에서 준비 안 된 완료 응시 수 (0이 아니면 채점을 시작하지 않는다).
   * mineReady: 이 응시가 준비됨. 채점 중이 아니면 pending 0.
   */
  highlightsGate: HighlightsGate;
  questions: SheetQuestion[];
  /** 소문항 번호 → 단서 (AI 대화·확인 질문과 답변·확인 답 일치·하이라이트). 채점 중에 그 시험의 하이라이트가 다 준비되기 전에는 null. */
  clues: Map<number, SheetClues> | null;
  /** 외국어 응시의 원문·한국어 번역. 한국어 응시면 null. */
  translation: SheetTranslation | null;
  /** 응시 전체의 확인 답 일치 네 칸 (예전 응시, 교수 참고). 단서가 닫혀 있으면 null. */
  verdictTally: VerdictTally | null;
  /** 회차 응시의 확인 질문 (시험 전체 3회)과 판정 한 번. 예전 응시이거나 단서가 닫혀 있으면 null. */
  followupRounds: SheetRounds | null;
  /** 직접 물어볼 학생: 체크한 이유와 결과 한 줄. 단서가 아니라 교수가 적은 것이라 늘 보낸다. */
  directAsks: DirectAsk[];
  /** 그 시험의 강의자료 이름과 단위 (인용을 "이름 · n쪽(절)"으로 보이려고). 학생 화면과 같은 이름(확장자 뗀 것)을 쓴다. */
  materials: { materialId: number; title: string; unit: MaterialUnit }[];
  /**
   * 작성 과정·응시 요약의 재료 (단서와 같이 연다): 제출 답안의 수정 이력(자동 저장마다 글 전체), 창 벗어남 줄.
   * 그 응시의 답안 칸·그 응시의 줄만 읽는다. 단서가 닫혀 있으면 null.
   */
  process: { revisions: ProcessRevision[]; away: ProcessAwayEvent[] } | null;
  /** 시험 답안을 낸 때 (응시 중 → 다음 단계로 넘어간 상태 변경). system이면 시간 끝 자동 제출. 아직이면 null. */
  submitted: { at: string; bySystem: boolean } | null;
  /** 답안지 사이 이동: 그 시험의 응시를 가명 순으로 놓았을 때 앞뒤 응시, 이 응시의 자리(1부터), 다음 미채점 응시와 미채점 수 (sheet-core). */
  neighbors: SheetNeighbors;
};

type HighlightsGate = { pending: number; mineReady: boolean };

const SHEET_ATTEMPT_SELECT =
  "id, pseudonym, status, language, started_at, translation_check_missed_at, highlights_excluded_at, exams!inner (id, title, status, sequential_subquestions), direct_asks (reason, result, result_at), state_changes (from_status, to_status, actor, created_at)" as const;

/** 응시 한 장의 답안지: 문항·채점 기준, 제출한 글(원문), 점수와 이력. 안 보이는 응시이거나 다른 시험의 응시면 null. */
export async function getAnswerSheet(professor: Professor, examId: number, attemptId: number): Promise<AnswerSheet | null> {
  if (![examId, attemptId].every(isPositiveInt)) return null;
  const db = professor.client;
  const attempt = must(await db.from("attempts").select(SHEET_ATTEMPT_SELECT).eq("id", attemptId).eq("exam_id", examId).maybeSingle());
  if (!attempt) return null;

  // 그 시험의 응시 읽기(이동·하이라이트 준비)는 시험 상태만 있으면 되므로 문항·답안 읽기와 같이 돌린다.
  const [{ questionRows, answerRows, materialRows, bodies }, { highlightsGate, neighbors }] = await Promise.all([
    readSheetRows(db, examId, attemptId).then(async (rows) => ({ ...rows, bodies: await readSubmittedBodies(db, rows.answerRows) })),
    readExamAttempts(db, examId, attemptId, attempt.exams.status),
  ]);
  // 하이라이트가 다 준비되기 전에는 단서를 보내지 않는다 (원문만 읽기로, grading-core).
  const open = highlightsGate.pending === 0;
  const [clues, process] = await Promise.all([
    open ? loadClues(db, attemptId, answerRows, rubricBySubquestion(questionRows)) : null,
    open ? readProcessRows(db, attemptId, answerRows) : null,
  ]);
  const submit = attempt.state_changes.filter((c) => c.from_status === "in_progress").sort((a, b) => a.created_at.localeCompare(b.created_at))[0];

  return {
    exam: { id: attempt.exams.id, title: attempt.exams.title, status: attempt.exams.status, sequential: attempt.exams.sequential_subquestions },
    attempt: {
      attemptId: attempt.id,
      pseudonym: attempt.pseudonym,
      status: attempt.status,
      language: attempt.language,
      translationCheckMissed: attempt.translation_check_missed_at !== null,
      highlightsExcluded: attempt.highlights_excluded_at !== null,
      startedAt: attempt.started_at,
    },
    highlightsGate,
    questions: buildSheetQuestions(sheetSource(questionRows, answerRows, bodies)),
    clues: clues?.bySubquestion ?? null,
    translation: isForeignLanguage(attempt.language) ? await loadTranslation(db, answerRows, open) : null,
    verdictTally: clues?.tally ?? null,
    followupRounds: clues?.rounds ?? null,
    directAsks: attempt.direct_asks.map((d) => ({ reason: d.reason as DirectAskReason, result: d.result, resultAt: d.result_at })),
    materials: materialRows.map((m) => ({ materialId: m.id, title: materialTitle(m.file_name), unit: materialUnit(m.source_type) })),
    process,
    submitted: submit ? { at: submit.created_at, bySystem: submit.actor === "system" } : null,
    neighbors,
  };
}

/** 작성 과정의 재료: 이 응시 답안 칸의 제출 답안 수정 이력(확인 답변 줄 말고)과 이 응시의 창 벗어남 줄. */
async function readProcessRows(db: ProfessorClient, attemptId: number, answers: readonly { id: number }[]) {
  const ids = answers.map((a) => a.id);
  const [revisions, away] = await Promise.all([
    ids.length === 0
      ? { data: [], error: null }
      : db.from("answer_revisions").select("id, answer_id, body, pasted, created_at").in("answer_id", ids).eq("is_followup", false).order("id"),
    db.from("away_events").select("id, attempt_id, kind, stage, subquestion_id, followup_round, created_at").eq("attempt_id", attemptId).order("id"),
  ]);
  return {
    revisions: must(revisions).map((r) => ({ id: r.id, answerId: r.answer_id, body: r.body, pasted: r.pasted, createdAt: r.created_at })),
    away: must(away).map((e) => ({ id: e.id, attemptId: e.attempt_id, kind: e.kind, stage: e.stage, subquestionId: e.subquestion_id, round: e.followup_round, createdAt: e.created_at })),
  };
}

type QuestionRow = {
  id: number;
  position: number;
  passage: string;
  subquestions: {
    id: number;
    position: number;
    prompt: string;
    char_limit: number;
    rubric_items: { id: number; position: number; name: string; description: string; points: number; related_pages: unknown }[];
  }[];
};
type AnswerRow = {
  id: number;
  subquestion_id: number;
  scores: { id: number; points: number; memo: string | null; created_at: string }[];
  answer_locks: { locked_at: string } | null;
};

/** 문항·채점 기준, 답안 칸과 점수, 강의자료. */
async function readSheetRows(db: ProfessorClient, examId: number, attemptId: number) {
  const [questions, answers, materials] = await Promise.all([
    db
      .from("questions")
      .select("id, position, passage, subquestions (id, position, prompt, char_limit, rubric_items (id, position, name, description, points, related_pages))")
      .eq("exam_id", examId),
    db.from("answers").select("id, subquestion_id, scores (id, points, memo, created_at), answer_locks (locked_at)").eq("attempt_id", attemptId),
    db.from("materials").select("id, file_name, source_type").eq("exam_id", examId).order("id"),
  ]);
  return { questionRows: must(questions), answerRows: must(answers), materialRows: must(materials) };
}

/** 제출한 글 = 확인 답변이 아닌 가장 최근 줄. 수정 이력은 자동 저장마다 쌓여 길어지므로 칸마다 한 줄만 받는다. */
async function readSubmittedBodies(db: ProfessorClient, answers: readonly { id: number }[]): Promise<string[]> {
  return Promise.all(
    answers.map(async (a) => {
      const data = must(
        await db.from("answer_revisions").select("body").eq("answer_id", a.id).eq("is_followup", false).order("id", { ascending: false }).limit(1).maybeSingle(),
      );
      return data?.body ?? "";
    }),
  );
}

/**
 * 그 시험의 응시를 한 번에 읽어 (가명 순, 학생 목록과 같은 순서) 두 가지를 낸다.
 * - 답안지 사이 이동: 앞뒤 응시, 다음 미채점 응시 (sheet-core).
 * - 하이라이트 준비 (grading-core): 채점 중일 때만 센다. 아니면 pending 0.
 */
async function readExamAttempts(
  db: ProfessorClient,
  examId: number,
  attemptId: number,
  examStatus: ExamStatus,
): Promise<{ highlightsGate: HighlightsGate; neighbors: SheetNeighbors }> {
  const all = must(
    await db.from("attempts").select("id, status, highlights_excluded_at, answers (id, scores (id), highlight_runs (answer_id))").eq("exam_id", examId).order("pseudonym"),
  );
  const neighbors = sheetNeighbors(
    all.map((a) => ({ attemptId: a.id, status: a.status, answers: a.answers.length, scored: a.answers.filter((w) => w.scores.length > 0).length })),
    attemptId,
  );
  if (examStatus !== "grading") return { highlightsGate: { pending: 0, mineReady: true }, neighbors };
  const mine = all.find((a) => a.id === attemptId);
  return { highlightsGate: { pending: pendingCount(all.map(readyRow)), mineReady: mine ? attemptReady(readyRow(mine)) : true }, neighbors };
}

function sheetSource(questions: readonly QuestionRow[], answers: readonly AnswerRow[], bodies: readonly string[]): SheetSource {
  return {
    questions: questions.map((q) => ({
      id: q.id,
      position: q.position,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        id: s.id,
        position: s.position,
        prompt: s.prompt,
        charLimit: s.char_limit,
        rubric: s.rubric_items.map((r) => ({ id: r.id, position: r.position, name: r.name, description: r.description, points: Number(r.points) })),
      })),
    })),
    answers: new Map(
      answers.map((a, i) => [
        a.subquestion_id,
        {
          answerId: a.id,
          body: bodies[i],
          lockedAt: a.answer_locks?.locked_at ?? null,
          scores: a.scores.map((s) => ({ id: s.id, points: Number(s.points), memo: s.memo, createdAt: s.created_at })),
        },
      ]),
    ),
  };
}

function rubricBySubquestion(questions: readonly QuestionRow[]): Map<number, RubricRef[]> {
  return new Map(
    questions.flatMap((q) =>
      q.subquestions.map((s) => [
        s.id,
        s.rubric_items.map((r) => ({ id: r.id, position: r.position, name: r.name, description: r.description, relatedPages: pageRefs(r.related_pages) })),
      ]),
    ),
  );
}
