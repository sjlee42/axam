import "server-only";

import type { AttemptStatus, ExamLanguage, ExamStatus } from "../../db-enums";
import type { MaterialUnit } from "../../exam-ai/materials";
import { isPositiveInt } from "../../ids";
import { isForeignLanguage } from "../../languages";
import { materialTitle, materialUnit } from "../../student/common";
import type { ProfessorClient } from "../../supabase/professor";
import { must } from "../../supabase/must";
import { cluesOpen, confidenceFromSessions, type Confidence } from "../confidence-core";
import type { DirectAsk, DirectAskReason } from "../direct-ask-core";
import { attemptReady, pendingCount, readyRow } from "../grading-core";
import { splitAvailable, splitRow } from "../highlights-core";
import { buildSheetQuestions, type SheetQuestion, type SheetSource } from "../sheet-core";
import type { VerdictTally } from "../signals-core";
import { loadClues, pageRefs, type RubricRef, type SheetClues } from "./answer-sheet-clues";
import { loadTranslation, type SheetTranslation } from "./answer-sheet-translation";
import type { Professor } from "./auth";

// 교수용 답안지 한 장 (C-5). 단서는 answer-sheet-clues.ts, 외국어 응시의 번역은 answer-sheet-translation.ts.

export type AnswerSheet = {
  exam: { id: number; title: string; status: ExamStatus };
  /** translationCheckMissed: 외국어 학생이 번역 확인을 (일부라도) 못 받았다 (attempts.translation_check_missed_at). highlightsExcluded: 측정에서 뺀 응시. */
  attempt: {
    attemptId: number;
    pseudonym: string;
    status: AttemptStatus;
    language: ExamLanguage | null;
    highlightsOn: boolean | null;
    translationCheckMissed: boolean;
    highlightsExcluded: boolean;
  };
  /**
   * 하이라이트 준비 (grading-core). pending: 그 시험에서 준비 안 된 완료 응시 수 (0이 아니면 채점을 시작하지 않는다).
   * mineReady: 이 응시가 준비됨. 채점 중이 아니면 pending 0.
   */
  highlightsGate: HighlightsGate;
  questions: SheetQuestion[];
  /** 하이라이트 켬·끔을 아직 나눌 수 있는지 (그 시험 전체). 그렇다면 답안지를 열기 전에 고르게 한다 (열면 채점 기록이 생겨 못 나눈다). */
  splitOpen: boolean;
  /** 확신 전·후 (응시마다 한 쌍). */
  confidence: Confidence;
  /** 소문항 번호 → 단서. 채점할 수 있는 답안지에서 "전"을 적기 전에는 null (읽지도 보내지도 않는다, confidence-core). */
  clues: Map<number, SheetClues> | null;
  /** 외국어 응시의 원문·한국어 번역 (C-5-5). 한국어 응시면 null. */
  translation: SheetTranslation | null;
  /** 응시 전체의 확인 답 일치 네 칸 (교수 참고). 단서가 닫혀 있으면 null. */
  verdictTally: VerdictTally | null;
  /** 직접 물어볼 학생: 체크한 이유와 결과 한 줄. 단서가 아니라 교수가 적은 것이라 늘 보낸다. */
  directAsks: DirectAsk[];
  /** 그 시험의 강의자료 이름과 단위 (인용을 "이름 · n쪽(절)"으로 보이려고). 학생 화면과 같은 이름(확장자 뗀 것)을 쓴다. */
  materials: { materialId: number; title: string; unit: MaterialUnit }[];
};

type HighlightsGate = { pending: number; mineReady: boolean };

const SHEET_ATTEMPT_SELECT =
  "id, pseudonym, status, language, highlights_on, translation_check_missed_at, highlights_excluded_at, exams!inner (id, title, status), work_sessions (stage, confidence_before, confidence_after), direct_asks (reason, result, result_at)" as const;

/** 응시 한 장의 답안지: 문항·채점 기준, 제출한 글(원문), 점수와 이력. 안 보이는 응시이거나 다른 시험의 응시면 null. */
export async function getAnswerSheet(professor: Professor, examId: number, attemptId: number): Promise<AnswerSheet | null> {
  if (![examId, attemptId].every(isPositiveInt)) return null;
  const db = professor.client;
  const attempt = must(await db.from("attempts").select(SHEET_ATTEMPT_SELECT).eq("id", attemptId).eq("exam_id", examId).maybeSingle());
  if (!attempt) return null;

  const { questionRows, answerRows, materialRows } = await readSheetRows(db, examId, attemptId);
  const bodies = await readSubmittedBodies(db, answerRows);
  const confidence = confidenceFromSessions(attempt.work_sessions);
  const { splitOpen, highlightsGate } = await readHighlightsGate(db, examId, attemptId, attempt.exams.status);
  // 하이라이트가 다 준비되기 전에는 단서를 보내지 않는다 (원문만 읽기로, grading-core).
  const open = cluesOpen(attempt.exams.status, attempt.status, confidence) && highlightsGate.pending === 0;
  const clues = open ? await loadClues(db, answerRows, rubricBySubquestion(questionRows), attempt.highlights_on) : null;

  return {
    exam: attempt.exams,
    attempt: {
      attemptId: attempt.id,
      pseudonym: attempt.pseudonym,
      status: attempt.status,
      language: attempt.language,
      highlightsOn: attempt.highlights_on,
      translationCheckMissed: attempt.translation_check_missed_at !== null,
      highlightsExcluded: attempt.highlights_excluded_at !== null,
    },
    highlightsGate,
    questions: buildSheetQuestions(sheetSource(questionRows, answerRows, bodies)),
    splitOpen,
    confidence,
    clues: clues?.bySubquestion ?? null,
    translation: isForeignLanguage(attempt.language) ? await loadTranslation(db, answerRows, open) : null,
    verdictTally: clues?.tally ?? null,
    directAsks: attempt.direct_asks.map((d) => ({ reason: d.reason as DirectAskReason, result: d.result, resultAt: d.result_at })),
    materials: materialRows.map((m) => ({ materialId: m.id, title: materialTitle(m.file_name), unit: materialUnit(m.source_type) })),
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
type AnswerRow = { id: number; subquestion_id: number; scores: { id: number; points: number; memo: string | null; created_at: string }[] };

/** 문항·채점 기준, 답안 칸과 점수, 강의자료. */
async function readSheetRows(db: ProfessorClient, examId: number, attemptId: number) {
  const [questions, answers, materials] = await Promise.all([
    db
      .from("questions")
      .select("id, position, passage, subquestions (id, position, prompt, char_limit, rubric_items (id, position, name, description, points, related_pages))")
      .eq("exam_id", examId),
    db.from("answers").select("id, subquestion_id, scores (id, points, memo, created_at)").eq("attempt_id", attemptId),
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

/** 나눠 채점을 고를 수 있는지와 하이라이트 준비. 채점 중일 때만 그 시험의 응시를 다 읽는다. */
async function readHighlightsGate(
  db: ProfessorClient,
  examId: number,
  attemptId: number,
  examStatus: ExamStatus,
): Promise<{ splitOpen: boolean; highlightsGate: HighlightsGate }> {
  if (examStatus !== "grading") return { splitOpen: false, highlightsGate: { pending: 0, mineReady: true } };
  const all = must(
    await db
      .from("attempts")
      .select("id, status, highlights_on, highlights_excluded_at, answers (scores (id), highlight_runs (answer_id)), work_sessions (stage)")
      .eq("exam_id", examId),
  );
  const mine = all.find((a) => a.id === attemptId);
  return {
    splitOpen: splitAvailable(examStatus, all.map(splitRow)),
    highlightsGate: { pending: pendingCount(all.map(readyRow)), mineReady: mine ? attemptReady(readyRow(mine)) : true },
  };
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
