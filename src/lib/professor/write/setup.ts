import "server-only";

import { createClaudeCall } from "../../ai/server";
import { splitRubric as splitRubricText } from "../../exam-ai/rubric-split";
import { CURRENT_RUBRIC_SPLIT_PROMPT } from "../../exam-ai/rubric-split-prompt";
import { parseExamCode } from "../../exam-code";
import { isPositiveInt } from "../../ids";
import { createAdminClient } from "../../supabase/admin";
import { isExamCodeFixed, isExamCodeTaken } from "../../db-errors";
import { requireProfessor, type Professor } from "../read/auth";
import { loadSetupDoc } from "../read/setup";
import { splitRubricCore, type RubricSplitResult } from "../rubric-split-core";
import {
  classifySetupError,
  DEFAULT_DURATION_MINUTES,
  examCodeEditable,
  parseNewExam,
  saveSetupCore,
  toSetupPayload,
  type Rulebook,
  type SetupRepo,
  type SetupSaveResult,
} from "../setup-core";
import { findVisibleExam } from "./shared";
import { must } from "../../supabase/must";

// 시험 만들기·시험ID·S1 설정 저장·[AI로 나누기] (setup-core, rubric-split-core). 쓰기 순서는 shared.ts 머리말.

/**
 * 새 시험 만들기 (작성 중). 규칙표는 가장 최근 버전을 쓴다. 시험은 지울 수 없으므로(데이터구조 "지울 수 없는 것들")
 * 화면은 제목과 시험ID를 먼저 받고 만든다. 시험 시간은 기본 60분, 설정 화면에서 고친다.
 * 시험ID가 다른 시험과 겹치면(대소문자 무시) code_taken.
 */
export async function createExam(input: {
  title: unknown;
  durationMinutes?: unknown;
  examCode: unknown;
}): Promise<{ ok: true; examId: number } | { ok: false; reason: "invalid" | "bad_exam_code" | "code_taken" }> {
  const parsed = parseNewExam({ title: input?.title, durationMinutes: input?.durationMinutes ?? DEFAULT_DURATION_MINUTES, examCode: input?.examCode });
  if (!parsed.ok) return parsed;
  const professor = await requireProfessor();
  // 규칙표는 로그인한 교수 모두 읽을 수 있다 (rulebooks_select_all). 가장 최근 버전.
  const rulebook = must(await professor.client.from("rulebooks").select("version").order("created_at", { ascending: false }).limit(1).single());
  const { data, error } = await createAdminClient()
    .from("exams")
    .insert({
      professor_id: professor.professorId,
      title: parsed.title,
      duration_minutes: parsed.durationMinutes,
      exam_code: parsed.examCode,
      rulebook_version: rulebook.version,
    })
    .select("id")
    .single();
  if (error && isExamCodeTaken(error)) return { ok: false, reason: "code_taken" };
  if (error) throw error;
  return { ok: true, examId: data.id };
}

/** 시험ID 바꾸기. 작성 중·점검 중에만 (그새 준비 완료로 넘어갔으면 DB 트리거가 막는다). */
export async function changeExamCode(input: {
  examId: unknown;
  examCode: unknown;
}): Promise<{ ok: true } | { ok: false; reason: "invalid" | "bad_exam_code" | "not_found" | "locked" | "code_taken" }> {
  const examId = input?.examId;
  if (!isPositiveInt(examId)) return { ok: false, reason: "invalid" };
  const examCode = parseExamCode(input?.examCode);
  if (!examCode) return { ok: false, reason: "bad_exam_code" };
  const professor = await requireProfessor();
  const exam = await findVisibleExam(professor.client, examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (!examCodeEditable(exam.status)) return { ok: false, reason: "locked" };
  const { error } = await createAdminClient().from("exams").update({ exam_code: examCode }).eq("id", examId);
  if (error && isExamCodeTaken(error)) return { ok: false, reason: "code_taken" };
  if (error && isExamCodeFixed(error)) return { ok: false, reason: "locked" };
  if (error) throw error;
  return { ok: true };
}

/** S1 저장 (문항·소문항·채점 기준·묶음·공통 확인 질문·시험 제목과 시간). 작성 중이면 전부, 점검 중이면 묶음만. */
export async function saveExamSetup(input: { examId: unknown; doc: unknown }): Promise<SetupSaveResult> {
  return saveSetupCore(input, setupRepo(await requireProfessor()));
}

/**
 * [AI로 나누기] (rubric-split-core): 채점 기준 문장을 항목으로 나눠 제안한다. DB에는 쓰지 않는다 (ai_calls 기록만).
 * 시험 확인은 설정 저장과 같은 findExam (교수의 로그인 정보로).
 */
export async function splitRubric(input: { examId: unknown; sentence: unknown; passage: unknown; prompt: unknown }): Promise<RubricSplitResult> {
  const professor = await requireProfessor();
  const call = createClaudeCall(createAdminClient());
  return splitRubricCore(input, setupRepo(professor), {
    prompt: CURRENT_RUBRIC_SPLIT_PROMPT,
    split: (inp, scope) => splitRubricText(inp, scope, { call }),
  });
}

/** 확인(findExam·loadDoc)은 교수의 로그인 정보로, 쓰기(save)는 서버 열쇠로 (서버 규칙 4). */
function setupRepo(professor: Professor): SetupRepo {
  const db = professor.client;
  return {
    async findExam(examId) {
      const exam = must(await db.from("exams").select("status, rulebooks (rules)").eq("id", examId).maybeSingle());
      return exam ? { status: exam.status, rules: (exam.rulebooks as unknown as { rules: Rulebook }).rules } : null;
    },
    async loadDoc(examId) {
      const exam = must(await db.from("exams").select("title, duration_minutes").eq("id", examId).single());
      return loadSetupDoc(db, examId, { title: exam.title, durationMinutes: exam.duration_minutes });
    },
    async save(examId, doc, bundlesOnly) {
      const { error } = await createAdminClient().rpc("save_exam_setup", {
        p_exam_id: examId,
        p_title: doc.title,
        p_duration_minutes: doc.durationMinutes,
        p_questions: toSetupPayload(doc),
        p_bundles_only: bundlesOnly,
      });
      if (!error) return { ok: true };
      const reason = classifySetupError(error.message);
      if (reason) return { ok: false, reason };
      throw error;
    },
  };
}
