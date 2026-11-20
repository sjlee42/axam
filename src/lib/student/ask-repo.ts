// ask-core의 AskRepo·RefusalRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것.
// 학생 화면용 표(서버 규칙 2) 밖에서 읽는 것은 근거 자료(materials·material_pages·Storage)뿐이다.
// 이것은 시험 AI에게 보내려고 읽고, 학생 화면(브라우저)으로는 나가지 않는다.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Bundle, BundleRules, PriorTurn } from "../exam-ai/judge";
import { attemptDeadline } from "../rules";
import type { Database } from "../supabase/database.types";
import type { AskRepo, RefusalRepo } from "./ask-core";
import { byPosition, materialTitle } from "./common";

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

      const [exam, questions, materials] = await Promise.all([
        db.from("exams").select("rulebooks (rules)").eq("id", examId).single(),
        db.from("questions").select("id, position, subquestions (id, position, prompt, bundle)").eq("exam_id", examId),
        db.from("materials").select("id, file_name, material_pages (count)").eq("exam_id", examId).order("id"),
      ]);
      if (exam.error) fail("exams lookup", exam.error);
      if (questions.error) fail("questions lookup", questions.error);
      if (materials.error) fail("materials lookup", materials.error);

      const rules = (exam.data.rulebooks as unknown as { rules: Partial<Record<Bundle, BundleRules>> }).rules;
      const forbiddenOf = (b: Bundle | null) => (b ? (rules[b]?.forbidden ?? []) : []);

      // (순서 값, id) 순으로 정렬한다. 질의 결과 순서는 정해져 있지 않아, 순서 값이 같을 때 매번 바뀌면 캐시가 깨진다.
      const examForbidden = [...questions.data].sort(byPosition).flatMap((q) =>
        [...q.subquestions]
          .sort(byPosition)
          .filter((s) => s.bundle !== null)
          .map((s) => ({ questionPosition: q.position, position: s.position, prompt: s.prompt, bundle: s.bundle as Bundle, forbidden: forbiddenOf(s.bundle) })),
      );

      return {
        answerId: answer.id,
        bundle: sub.bundle,
        aiQuestionLimit: sub.ai_question_limit,
        rules: sub.bundle ? (rules[sub.bundle] ?? null) : null,
        passage: sub.questions.passage,
        subquestionPrompt: sub.prompt,
        examForbidden,
        materials: materials.data.map((m) => {
          // 쪽 정보가 없으면 0을 넘긴다. 판정 함수는 확인할 수 없는 쪽을 모두 버린다 (예전에는 검사를 건너뛰어 가짜 쪽이 그대로 나갔다).
          // 열린 시험에 쪽 정보 없는 자료가 있는 것은 설정 잘못이라 크게 남긴다.
          const pageCount = (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0;
          if (pageCount === 0) console.error(`material ${m.id} has no material_pages; cited pages cannot be checked`);
          return { materialId: m.id, title: materialTitle(m.file_name), pageCount };
        }),
      };
    },

    async loadHistory(answerId) {
      const { data, error } = await db.from("ai_turns").select("question, outcome, reply").eq("answer_id", answerId).order("id");
      if (error) fail("ai_turns lookup", error);
      return data.map((t) => ({ question: t.question, outcome: t.outcome as PriorTurn["outcome"], reply: t.reply }));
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
      const { data, error } = await db
        .from("ai_turns")
        .insert({
          answer_id: answerId,
          question: turn.question,
          outcome: turn.outcome,
          reason: turn.reason,
          reply: turn.reply,
          cited_pages: turn.citedPages,
        })
        .select("id")
        .single();
      if (error) {
        if (error.message.includes("ai question limit reached")) return { ok: false, reason: "limit" };
        if (error.message.includes("past deadline")) return { ok: false, reason: "past_deadline" };
        if (error.message.includes("wrong stage")) return { ok: false, reason: "wrong_stage" };
        fail("ai_turns insert", error);
      }
      // 실제 순번 = 저장한 뒤 같은 답안 칸에서 이 줄까지의 줄 수 (findTurn·화면의 대화 번호와 같은 id 순).
      // 남는 틈: id는 저장이 끝나기 전에 정해진다. 같은 칸에 거의 같은 순간 두 줄이 들어와 앞 id가 늦게 끝나면
      // 그 줄을 빼고 세어 번호가 하나 작게 나갈 수 있다. 화면을 다시 열면 DB 순서로 맞춰진다.
      const { count, error: countError } = await db
        .from("ai_turns")
        .select("id", { count: "exact", head: true })
        .eq("answer_id", answerId)
        .lte("id", data.id);
      if (countError) fail("ai_turns count", countError);
      return { ok: true, turnNo: count ?? 1 };
    },

    async beginAsk(answerId, maxTurns, leaseSeconds) {
      const { data, error } = await db.rpc("begin_ai_ask", { p_answer_id: answerId, p_max_turns: maxTurns, p_lease_seconds: leaseSeconds });
      if (error) {
        // 거절 이유는 문구가 아니라 전용 SQLSTATE로 가린다 (마이그레이션 ai_ask_lease).
        if (error.code === "AX002") return { ok: false, reason: "busy" };
        if (error.code === "AX003") return { ok: false, reason: "turn_limit" };
        fail("begin_ai_ask", error);
      }
      return { ok: true, token: data };
    },

    async endAsk(answerId, token) {
      const { error } = await db.from("ai_ask_leases").delete().eq("answer_id", answerId).eq("token", token);
      if (error) fail("ai_ask_leases delete", error);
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
