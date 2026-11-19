// ask-core의 AskRepo·RefusalRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것.
// 학생 화면용 표(서버 규칙 2) 밖에서 읽는 것은 근거 자료(materials·material_pages·Storage)뿐이다.
// 이것은 시험 AI에게 보내려고 읽고, 학생 화면(브라우저)으로는 나가지 않는다.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Bundle, BundleRules } from "../exam-ai/judge";
import { attemptDeadline } from "../rules";
import type { Database, TablesInsert } from "../supabase/database.types";
import type { AskContext, AskRepo, RefusalRepo } from "./ask-core";

type Db = SupabaseClient<Database>;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

/** 근거 자료가 든 Storage 버킷 (scripts/dev_upload_material.ts와 같은 값). */
const MATERIALS_BUCKET = "materials";

export function createAskRepo(db: Db): AskRepo {
  return {
    async loadAskContext(attemptId, examId, subquestionId) {
      const { data: answer, error } = await db
        .from("answers")
        .select("id, subquestions!inner (id, prompt, bundle, ai_question_limit, questions!inner (exam_id, passage))")
        .eq("attempt_id", attemptId)
        .eq("subquestion_id", subquestionId)
        .maybeSingle();
      if (error) fail("answers lookup", error);
      if (!answer || answer.subquestions.questions.exam_id !== examId) return null;
      const sub = answer.subquestions;

      const [exam, questions, materials, turns] = await Promise.all([
        db.from("exams").select("rulebooks (rules)").eq("id", examId).single(),
        db.from("questions").select("position, subquestions (position, prompt, bundle)").eq("exam_id", examId),
        db.from("materials").select("id, file_name, material_pages (count)").eq("exam_id", examId).order("id"),
        db.from("ai_turns").select("question, outcome, reply").eq("answer_id", answer.id).order("id"),
      ]);
      if (exam.error) fail("exams lookup", exam.error);
      if (questions.error) fail("questions lookup", questions.error);
      if (materials.error) fail("materials lookup", materials.error);
      if (turns.error) fail("ai_turns lookup", turns.error);

      const rules = (exam.data.rulebooks as unknown as { rules: Partial<Record<Bundle, BundleRules>> }).rules;
      const forbiddenOf = (b: Bundle | null) => (b ? (rules[b]?.forbidden ?? []) : []);

      const examForbidden = questions.data
        .flatMap((q) =>
          q.subquestions
            .filter((s) => s.bundle !== null)
            .map((s) => ({ questionPosition: q.position, position: s.position, prompt: s.prompt, bundle: s.bundle as Bundle, forbidden: forbiddenOf(s.bundle) })),
        )
        .sort((a, b) => a.questionPosition - b.questionPosition || a.position - b.position);

      return {
        answerId: answer.id,
        bundle: sub.bundle,
        aiQuestionLimit: sub.ai_question_limit,
        rules: sub.bundle ? (rules[sub.bundle] ?? null) : null,
        passage: sub.questions.passage,
        subquestionPrompt: sub.prompt,
        examForbidden,
        materials: materials.data.map((m) => {
          const count = (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0;
          return { materialId: m.id, title: m.file_name.replace(/\.pdf$/i, ""), pageCount: count > 0 ? count : undefined };
        }),
        history: turns.data.map((t) => ({ question: t.question, outcome: t.outcome as AskContext["history"][number]["outcome"], reply: t.reply })),
        answeredCount: turns.data.filter((t) => t.outcome === "answered").length,
      };
    },

    async loadMaterialPdf(materialId) {
      const { data: m, error } = await db.from("materials").select("storage_path").eq("id", materialId).single();
      if (error) fail("materials lookup", error);
      const { data: blob, error: dlError } = await db.storage.from(MATERIALS_BUCKET).download(m.storage_path);
      if (dlError) fail("materials download", dlError);
      return Buffer.from(await blob.arrayBuffer()).toString("base64");
    },

    async currentDeadline(attemptId) {
      const { data, error } = await db
        .from("attempts")
        .select("status, started_at, exams!inner (duration_minutes), time_extensions (seconds)")
        .eq("id", attemptId)
        .single();
      if (error) fail("attempts lookup", error);
      if (data.status !== "in_progress" || !data.started_at) return null;
      return attemptDeadline(new Date(data.started_at), data.exams.duration_minutes, data.time_extensions.map((x) => x.seconds));
    },

    async insertTurn(answerId, turn) {
      const { error } = await db.from("ai_turns").insert({
        answer_id: answerId,
        question: turn.question,
        outcome: turn.outcome,
        reason: turn.reason,
        reply: turn.reply,
        cited_pages: turn.citedPages,
      });
      if (!error) return "ok";
      if (error.message.includes("ai question limit reached")) return "limit";
      if (error.message.includes("past deadline")) return "past_deadline";
      if (error.message.includes("wrong stage")) return "wrong_stage";
      fail("ai_turns insert", error);
    },
  };
}

export function createRefusalRepo(db: Db): RefusalRepo {
  return {
    async findTurn(attemptId, subquestionId, turnNo) {
      const { data: answer, error } = await db
        .from("answers")
        .select("id")
        .eq("attempt_id", attemptId)
        .eq("subquestion_id", subquestionId)
        .maybeSingle();
      if (error) fail("answers lookup", error);
      if (!answer) return null;
      const { data, error: turnError } = await db
        .from("ai_turns")
        .select("id, outcome")
        .eq("answer_id", answer.id)
        .order("id")
        .range(turnNo - 1, turnNo - 1);
      if (turnError) fail("ai_turns lookup", turnError);
      return data[0] ?? null;
    },

    async insertRefusalReport(turnId) {
      const { error } = await db.from("ai_refusal_reports").insert({ ai_turn_id: turnId });
      if (!error) return "ok";
      if (error.code === "23505") return "duplicate";
      fail("ai_refusal_reports insert", error);
    },
  };
}

/** Claude 호출 기록 한 줄 (callClaude의 deps.log). */
export function createAiCallLogger(db: Db) {
  return async (row: TablesInsert<"ai_calls">) => {
    const { error } = await db.from("ai_calls").insert(row);
    if (error) fail("ai_calls insert", error);
  };
}
