import "server-only";

import type { ExamStatus } from "../../db-enums";
import type { MaterialUnit } from "../../exam-ai/materials";
import type { GlossaryRow } from "../../exam-ai/translate-glossary";
import { parseGlossary } from "../../glossary";
import { isPositiveInt } from "../../ids";
import { foreignLanguagesFromDb, type ForeignLanguage } from "../../languages";
import { readMaterialPageRows } from "../../materials/repo";
import { materialUnit } from "../../student/common";
import type { ProfessorClient } from "../../supabase/professor";
import { must } from "../../supabase/must";
import { parseSourceType, type SourceType } from "../materials-core";
import { buildSetupDoc, type Rulebook, type SetupDoc } from "../setup-core";
import { missingTranslationCounts, rowKey } from "../translation-core";
import type { Professor } from "./auth";

// S1 설정 화면 읽기: 설정 문서, 강의자료, 문항 번역 자리, 개념어 대응표 (교수의 로그인 정보로, auth.ts 머리말).

export type ExamSetup = {
  /**
   * foreignLanguages: 시험이 내놓는 응시 외국어 (exams.foreign_languages, exam-languages-core).
   * sequential: 소문항 순서대로 풀기 (exams.sequential_subquestions, exam-sequential-core).
   */
  exam: { id: number; status: ExamStatus; rulebookVersion: string; foreignLanguages: ForeignLanguage[]; sequential: boolean };
  doc: SetupDoc;
  rules: Rulebook;
  /** 강의자료 한 줄: 쪽(절) 수와 옮긴 수, 마지막 변환 실패 이유. 쪽 글자는 싣지 않는다 ([글자 보기]가 따로 읽는다). */
  materials: { id: number; fileName: string; sourceType: SourceType; pages: number; converted: number; error: string | null }[];
  /** 끝나지 않은 응시 수 (채점 중에 [응시 닫기]를 다시 보여 줄지). */
  unfinishedAttempts: number;
};

/** S1 설정 화면: 시험 제목·시간, 문항·소문항·채점 기준·공통 확인 질문, 그 시험이 쓰는 규칙표. 안 보이는 시험이면 null. */
export async function getExamSetup(professor: Professor, examId: number): Promise<ExamSetup | null> {
  if (!isPositiveInt(examId)) return null;
  const db = professor.client;
  const exam = must(
    await db.from("exams").select("id, title, status, duration_minutes, rulebook_version, foreign_languages, sequential_subquestions, rulebooks (rules)").eq("id", examId).maybeSingle(),
  );
  if (!exam) return null;
  const [doc, materials, unfinished] = await Promise.all([
    loadSetupDoc(db, examId, { title: exam.title, durationMinutes: exam.duration_minutes }),
    db
      .from("materials")
      .select("id, file_name, source_type, convert_error, pages:material_pages (count), converted:material_pages (count)")
      .eq("exam_id", examId)
      .not("converted.body", "is", null)
      .order("id"),
    db.from("attempts").select("id", { count: "exact", head: true }).eq("exam_id", examId).in("status", ["in_progress", "followup", "translation_check"]),
  ]);
  const materialRows = must(materials);
  if (unfinished.error) throw unfinished.error; // 개수만 받는 요청이라 data가 없다
  return {
    exam: {
      id: exam.id,
      status: exam.status,
      rulebookVersion: exam.rulebook_version,
      foreignLanguages: foreignLanguagesFromDb(exam.foreign_languages),
      sequential: exam.sequential_subquestions,
    },
    doc,
    rules: (exam.rulebooks as unknown as { rules: Rulebook }).rules,
    materials: materialRows.map((m) => ({
      id: m.id,
      fileName: m.file_name,
      sourceType: parseSourceType(m.source_type),
      pages: m.pages[0]?.count ?? 0,
      converted: m.converted[0]?.count ?? 0,
      error: m.convert_error,
    })),
    unfinishedAttempts: unfinished.count ?? 0,
  };
}

export type MaterialText = { fileName: string; unit: MaterialUnit; pages: { page: number; body: string | null }[] };

/** [글자 보기]: 강의자료 하나의 옮긴 글자 (body null = 아직 안 옮김). 교수의 로그인 정보로 읽는다. 안 보이거나 다른 시험의 자료면 null. */
export async function getMaterialText(professor: Professor, examId: number, materialId: number): Promise<MaterialText | null> {
  if (![examId, materialId].every(isPositiveInt)) return null;
  const data = must(
    await professor.client.from("materials").select("file_name, source_type, material_pages (count)").eq("id", materialId).eq("exam_id", examId).maybeSingle(),
  );
  if (!data) return null;
  const pages = await readMaterialPageRows(professor.client, materialId, data.material_pages[0]?.count ?? 0);
  return { fileName: data.file_name, unit: materialUnit(data.source_type), pages };
}

/** 그 시험에 이미 있는 문항 번역의 자리 (translation-core rowKey). 교수의 로그인 정보로 읽는다. */
export async function existingTranslationKeys(db: ProfessorClient, doc: SetupDoc): Promise<Set<string>> {
  const ids = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null).join(",") || "0";
  const qIds = ids(doc.questions.map((q) => q.id));
  const sIds = ids(doc.questions.flatMap((q) => q.subquestions.map((s) => s.id)));
  const fIds = ids(doc.questions.flatMap((q) => q.subquestions.flatMap((s) => s.commonFollowups.map((f) => f.id))));
  const data = must(
    await db
      .from("content_translations")
      .select("question_id, subquestion_id, followup_sample_id, part, language")
      .or(`question_id.in.(${qIds}),subquestion_id.in.(${sIds}),followup_sample_id.in.(${fIds})`),
  );
  return new Set(
    data.flatMap((t) =>
      t.language === "ko"
        ? []
        : [rowKey({ part: t.part as Parameters<typeof rowKey>[0]["part"], language: t.language, questionId: t.question_id, subquestionId: t.subquestion_id, followupSampleId: t.followup_sample_id })],
    ),
  );
}

/** 언어별로 빠진 문항 번역 수 (설정 화면의 [번역 만들기]). */
export async function getMissingTranslations(professor: Professor, doc: SetupDoc): Promise<Record<ForeignLanguage, number>> {
  return missingTranslationCounts(doc, await existingTranslationKeys(professor.client, doc));
}

/** 그 시험의 개념어 대응표 (설정 화면에서 읽어 보기). 아직 뽑지 않았으면 null. 교수의 로그인 정보로 읽는다. */
export async function getExamGlossary(professor: Professor, examId: number): Promise<GlossaryRow[] | null> {
  const data = must(await professor.client.from("exam_glossaries").select("terms").eq("exam_id", examId).maybeSingle());
  return data ? parseGlossary(data.terms) : null;
}

/** 저장된 설정 (교수의 로그인 정보로). write/setup.ts의 점검 중 비교도 이것을 쓴다. */
export async function loadSetupDoc(db: ProfessorClient, examId: number, exam: { title: string; durationMinutes: number }): Promise<SetupDoc> {
  const data = must(
    await db
      .from("questions")
      .select(
        "id, position, passage, subquestions (id, position, prompt, char_limit, bundle, ai_question_limit, rubric_items (id, position, name, description, points, ai_suggested), followup_samples (id, kind, body, is_common))",
      )
      .eq("exam_id", examId),
  );
  return buildSetupDoc(
    exam,
    data.map((q) => ({
      id: q.id,
      position: q.position,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        id: s.id,
        position: s.position,
        prompt: s.prompt,
        charLimit: s.char_limit,
        bundle: s.bundle,
        aiQuestionLimit: s.ai_question_limit,
        rubric: s.rubric_items.map((r) => ({
          id: r.id,
          position: r.position,
          name: r.name,
          description: r.description,
          points: Number(r.points),
          aiSuggested: r.ai_suggested,
        })),
        followups: s.followup_samples.map((f) => ({ id: f.id, kind: f.kind, body: f.body, isCommon: f.is_common })),
      })),
    })),
  );
}
