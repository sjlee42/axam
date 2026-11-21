import "server-only";

import type { AttemptStatus } from "../../db-enums";
import { isPositiveInt } from "../../ids";
import { latestById } from "../../latest";
import { must } from "../../supabase/must";
import { confidenceFromSessions } from "../confidence-core";
import type { ExportSource } from "../export-core";
import type { Professor } from "./auth";

// 점수 CSV 내보내기의 읽기 (export-core가 CSV로 만든다).

const byPosition = (a: { position: number; id: number }, b: { position: number; id: number }) => a.position - b.position || a.id - b.id;

/** 점수 CSV의 재료 (export-core). 안 보이는 시험이면 null. 상태 이름은 화면 글(statusLabel)로 바꿔 넣도록 부르는 쪽이 준다. */
export async function getScoresExport(
  professor: Professor,
  examId: number,
  statusLabel: (s: AttemptStatus) => string,
): Promise<{ title: string; source: ExportSource } | null> {
  if (!isPositiveInt(examId)) return null;
  const db = professor.client;
  const exam = must(await db.from("exams").select("id, title").eq("id", examId).maybeSingle());
  if (!exam) return null;
  const [questionsRes, attemptsRes] = await Promise.all([
    db.from("questions").select("id, position, subquestions (id, position)").eq("exam_id", examId),
    db
      .from("attempts")
      .select("id, pseudonym, status, highlights_on, answers (subquestion_id, scores (id, points)), work_sessions (stage, confidence_before, confidence_after)")
      .eq("exam_id", examId)
      .order("pseudonym"),
  ]);
  const questions = must(questionsRes);
  const attempts = must(attemptsRes);

  const subquestions = [...questions]
    .sort(byPosition)
    .flatMap((q) => [...q.subquestions].sort(byPosition).map((s) => ({ subquestionId: s.id, questionPosition: q.position, position: s.position })));
  return {
    title: exam.title,
    source: {
      subquestions,
      attempts: attempts.map((a) => ({
        attemptId: a.id,
        pseudonym: a.pseudonym,
        status: a.status,
        statusLabel: statusLabel(a.status),
        highlightsOn: a.highlights_on,
        confidence: confidenceFromSessions(a.work_sessions),
        scores: new Map(
          a.answers.flatMap((w) => {
            const latest = latestById(w.scores);
            return latest ? [[w.subquestion_id, Number(latest.points)] as [number, number]] : [];
          }),
        ),
      })),
    },
  };
}
