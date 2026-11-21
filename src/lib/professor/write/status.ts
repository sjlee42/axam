import "server-only";

import { createSubmitRepo } from "../../student/exam-repo";
import { splitIntoSentences } from "../../student/submit-core";
import { createAdminClient } from "../../supabase/admin";
import { isExamHasAttempts, isGradingStarted, isMaterialsNotConverted, MATERIALS_NOT_CONVERTED } from "../../db-errors";
import { isPositiveInt } from "../../ids";
import { requireProfessor, type Professor } from "../read/auth";
import { existingTranslationKeys, getExamSetup } from "../read/setup";
import { changeExamStatusCore, finishAttemptOnClose, UNFINISHED, type StatusRepo, type StatusResult } from "../status-core";
import { missingTranslationCounts } from "../translation-core";
import { endedAtNotBefore, findVisibleExam } from "./shared";
import { must } from "../../supabase/must";

// 시험 상태 버튼과 S1 작업 시간 (status-core). 쓰기 순서는 shared.ts 머리말.

/** 시험 상태 버튼 (status-core). 넘어가기 전에 갖출 것을 다시 세고, [응시 닫기]는 끝나지 않은 응시를 끝까지 넘긴다. */
export async function changeExamStatus(input: { examId: unknown; action: unknown; setupSessionId?: unknown }): Promise<StatusResult> {
  return changeExamStatusCore(input, statusRepo(await requireProfessor()));
}

/**
 * S1 작업 시간 (FRD 9절 "교수의 준비 시간: S1·S2 화면에서 작업한 시간"). 설정 화면이 보이면 기록을 열고, 숨겨지거나 [선택 완료]를 누르면 닫는다.
 * 여러 날에 나눠 쓰면 기록이 여러 줄이 된다. 준비 시간은 끝 시각이 있는 줄을 더한다. 작성 중일 때만 연다.
 */
export async function startSetupSession(input: { examId: unknown }): Promise<{ ok: true; sessionId: number } | { ok: false }> {
  const professor = await requireProfessor();
  const examId = input?.examId;
  if (!isPositiveInt(examId)) return { ok: false };
  const exam = await findVisibleExam(professor.client, examId);
  if (!exam || exam.status !== "draft") return { ok: false };
  const session = must(await createAdminClient().from("work_sessions").insert({ exam_id: examId, stage: "setup" }).select("id").single());
  return { ok: true, sessionId: session.id };
}

export async function endSetupSession(input: { examId: unknown; sessionId: unknown }): Promise<void> {
  const professor = await requireProfessor();
  const { examId, sessionId } = input ?? {};
  if (typeof examId !== "number" || typeof sessionId !== "number" || !Number.isSafeInteger(examId) || !Number.isSafeInteger(sessionId)) return;
  await endSetupSessionRow(professor, examId, sessionId);
}

/** 그 시험의 열린 S1 기록이면 끝 시각을 적는다 (교수의 로그인 정보로 보이는지 먼저, 쓰기는 서버 열쇠로). */
async function endSetupSessionRow(professor: Professor, examId: number, sessionId: number): Promise<void> {
  const open = must(
    await professor.client
      .from("work_sessions")
      .select("started_at")
      .eq("id", sessionId)
      .eq("exam_id", examId)
      .eq("stage", "setup")
      .is("ended_at", null)
      .maybeSingle(),
  );
  if (!open) return;
  must(await createAdminClient().from("work_sessions").update({ ended_at: endedAtNotBefore(open.started_at) }).eq("id", sessionId).is("ended_at", null));
}

function statusRepo(professor: Professor): StatusRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    findExam: (examId) => findVisibleExam(db, examId),
    async readiness(examId) {
      const setup = await getExamSetup(professor, examId);
      if (!setup) throw new Error(`readiness: exam ${examId} not visible`);
      const [have, attemptsResult] = await Promise.all([
        existingTranslationKeys(db, setup.doc),
        db.from("attempts").select("status, highlights_on, answers (id, scores (id)), work_sessions (stage)").eq("exam_id", examId),
      ]);
      const attempts = must(attemptsResult);
      // 자리는 번역을 만드는 쪽(translation-core)과 같은 목록이다
      return {
        doc: setup.doc,
        rules: setup.rules,
        materials: setup.materials.map((m) => ({ fileName: m.fileName, pages: m.pages, converted: m.converted })),
        missingTranslations: missingTranslationCounts(setup.doc, have),
        foreignLanguages: setup.exam.foreignLanguages,
        attempts: attempts.map((a) => ({
          status: a.status,
          answers: a.answers.length,
          scoredAnswers: a.answers.filter((w) => w.scores.length > 0).length,
          gradingOpened: a.highlights_on !== null || a.work_sessions.some((ws) => ws.stage === "grading"),
        })),
      };
    },
    async changeStatus(examId, from, to) {
      const { data, error } = await admin.rpc("change_exam_status", { p_exam_id: examId, p_from: from, p_to: to, p_actor: "professor" });
      // 글자 없는 자료가 있으면 DB가 막는다 (마이그레이션 material_text, 예외 글에 이 낱말이 들어 있다)
      if (error && isMaterialsNotConverted(error)) return MATERIALS_NOT_CONVERTED;
      // 되돌리기를 미리 본 뒤 그사이 학생이 들어오거나 점수가 들어가면 DB가 막는다 (마이그레이션 exam_status_back)
      if (error && isExamHasAttempts(error)) return "attempt_records";
      if (error && isGradingStarted(error)) return "grading_started";
      if (error) throw error;
      return data === true;
    },
    async unfinishedAttempts(examId) {
      const rows = must(await db.from("attempts").select("id").eq("exam_id", examId).in("status", [...UNFINISHED]).order("id"));
      return rows.map((a) => a.id);
    },
    async finishAttempt(attemptId) {
      const submit = createSubmitRepo(admin);
      await finishAttemptOnClose(attemptId, {
        attempt: async (id) => must(await db.from("attempts").select("status, language").eq("id", id).single()),
        async markTranslationMissed(id) {
          must(await admin.from("attempts").update({ translation_check_missed_at: new Date().toISOString() }).eq("id", id).is("translation_check_missed_at", null));
        },
        changeStatus: (id, from, to) => submit.changeStatus(id, from, to, "professor"),
        split: (id, isFollowup) => splitIntoSentences(id, isFollowup, submit),
      });
    },
    endSetupSession: (examId, sessionId) => endSetupSessionRow(professor, examId, sessionId),
  };
}
