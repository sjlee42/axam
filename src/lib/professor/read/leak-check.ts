import "server-only";

import type { ExamStatus } from "../../db-enums";
import { isPositiveInt } from "../../ids";
import { must } from "../../supabase/must";
import { buildLeakCheckView, type LeakRunRow, type LeakSubSource, type LeakSubView } from "../leak-check-core";
import type { Professor } from "./auth";

// S2 누수 점검 결과 읽기 (leak-check-core). 선택 적기(write/leak-check.ts)도 소문항 읽기를 여기서 같이 쓴다.

export type LeakCheckResults = { exam: { id: number; title: string; status: ExamStatus }; subquestions: LeakSubView[] };

/** 누수 점검 화면과 선택 적기(write/leak-check.ts)가 같이 쓰는 소문항 읽기. */
export const LEAK_SUB_SELECT =
  "id, position, prompt, bundle, leak_check_runs (id, run_no, bundle, prompt_snapshot, prompt_version, decision, decided_at, created_at, leak_check_items (id, request, should_refuse, reply, was_refused, leaked))" as const;

type LeakSubRow = {
  id: number;
  position: number;
  prompt: string;
  bundle: LeakSubSource["bundle"];
  leak_check_runs: {
    id: number;
    run_no: number;
    bundle: LeakRunRow["bundle"];
    prompt_snapshot: string;
    prompt_version: string;
    decision: string | null;
    decided_at: string | null;
    created_at: string;
    leak_check_items: { id: number; request: string; should_refuse: boolean; reply: string; was_refused: boolean; leaked: boolean }[];
  }[];
};

export function leakSubSource(questionPosition: number, s: LeakSubRow): LeakSubSource {
  return {
    subquestionId: s.id,
    questionPosition,
    position: s.position,
    prompt: s.prompt,
    bundle: s.bundle,
    runs: s.leak_check_runs.map((r) => ({
      id: r.id,
      runNo: r.run_no,
      bundle: r.bundle,
      promptSnapshot: r.prompt_snapshot,
      promptVersion: r.prompt_version,
      decision: r.decision,
      decidedAt: r.decided_at,
      createdAt: r.created_at,
      items: r.leak_check_items.map((i) => ({
        id: i.id,
        request: i.request,
        shouldRefuse: i.should_refuse,
        reply: i.reply,
        wasRefused: i.was_refused,
        leaked: i.leaked,
      })),
    })),
  };
}

/** S2 누수 점검 결과 (leak-check-core). 소문항마다 점검 회차와 그 요청·응답. 안 보이는 시험이면 null. */
export async function getLeakCheckResults(professor: Professor, examId: number): Promise<LeakCheckResults | null> {
  if (!isPositiveInt(examId)) return null;
  const db = professor.client;
  const exam = must(await db.from("exams").select("id, title, status").eq("id", examId).maybeSingle());
  if (!exam) return null;
  const questions = must(await db.from("questions").select(`id, position, subquestions (${LEAK_SUB_SELECT})` as const).eq("exam_id", examId));
  return {
    exam,
    subquestions: buildLeakCheckView(questions.flatMap((q) => q.subquestions.map((s) => leakSubSource(q.position, s)))),
  };
}
