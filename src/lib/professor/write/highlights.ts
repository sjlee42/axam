import "server-only";

import { randomInt } from "node:crypto";

import { createAdminClient } from "../../supabase/admin";
import { isHighlightAssignConflict } from "../../db-errors";
import {
  assignHighlightsCore,
  excludeHighlightsCore,
  splitRow,
  type AssignResult,
  type ExcludeRepo,
  type ExcludeResult,
  type HighlightsRepo,
} from "../highlights-core";
import { requireProfessor, type Professor } from "../read/auth";
import { findVisibleExam } from "./shared";
import { must } from "../../supabase/must";

// 하이라이트 켬·끔 배정과 측정 제외 (highlights-core). 쓰기 순서는 shared.ts 머리말.

/** crypto 난수의 범위 (0 이상 2^32 미만 정수 → 0 이상 1 미만). */
const RANDOM_RANGE = 2 ** 32;

/** 하이라이트 켬·끔 배정 (highlights-core). 어느 쪽인지는 서버의 crypto 난수로 정한다. */
export async function assignHighlights(input: { examId: unknown }): Promise<AssignResult> {
  return assignHighlightsCore(input, highlightsRepo(await requireProfessor()), () => randomInt(0, RANDOM_RANGE) / RANDOM_RANGE);
}

/** [하이라이트 없이 채점 (측정에서 제외)] (highlights-core). 한 번 적으면 되돌릴 수 없다. */
export async function excludeHighlights(input: { attemptId: unknown }): Promise<ExcludeResult> {
  return excludeHighlightsCore(input, excludeRepo(await requireProfessor()));
}

function highlightsRepo(professor: Professor): HighlightsRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    findExam: (examId) => findVisibleExam(db, examId),
    async listAttempts(examId) {
      // 분량 = 제출한 답안 문장(확인 답변 말고) 글자 수 합. 완료된 응시는 제출 때 문장으로 나뉘어 있다.
      const rows = must(
        await db
          .from("attempts")
          .select("id, status, highlights_on, highlights_excluded_at, answers (scores (id), sentences (body, is_followup)), work_sessions (stage)")
          .eq("exam_id", examId),
      );
      return rows.map((a) => ({
        ...splitRow(a),
        attemptId: a.id,
        length: a.answers.reduce((sum, w) => sum + w.sentences.filter((x) => !x.is_followup).reduce((n, x) => n + [...x.body].length, 0), 0),
      }));
    },
    async assign(examId, on, off) {
      const { error } = await admin.rpc("assign_highlights", { p_exam_id: examId, p_on: on, p_off: off });
      if (!error) return "ok";
      if (isHighlightAssignConflict(error)) return "conflict";
      throw error;
    },
  };
}

/** 확인은 교수의 로그인 정보로, 적기는 서버 열쇠로. 두 번 적기는 "비어 있을 때만"과 DB guard_attempt(한 번 적으면 고정)가 막는다. */
function excludeRepo(professor: Professor): ExcludeRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAttempt(attemptId) {
      const attempt = must(
        await db.from("attempts").select("status, highlights_excluded_at, exams!inner (status), work_sessions (stage)").eq("id", attemptId).maybeSingle(),
      );
      if (!attempt) return null;
      return {
        examStatus: attempt.exams.status,
        attemptStatus: attempt.status,
        excluded: attempt.highlights_excluded_at !== null,
        opened: attempt.work_sessions.some((w) => w.stage === "grading"),
      };
    },
    async exclude(attemptId) {
      const updated = must(
        await admin.from("attempts").update({ highlights_excluded_at: new Date().toISOString() }).eq("id", attemptId).is("highlights_excluded_at", null).select("id"),
      );
      return updated.length === 1;
    },
  };
}
