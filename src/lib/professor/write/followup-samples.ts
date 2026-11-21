import "server-only";

import { createClaudeCall } from "../../ai/server";
import { makeExampleAnswers } from "../../exam-ai/example-answer";
import { CURRENT_EXAMPLE_ANSWER_PROMPT } from "../../exam-ai/example-answer-prompt";
import { generateFollowupQuestion } from "../../exam-ai/followup";
import { CURRENT_FOLLOWUP_PROMPT } from "../../exam-ai/followup-prompt";
import { createAdminClient } from "../../supabase/admin";
import { isContentLocked } from "../../db-errors";
import {
  makeFollowupSamplesCore,
  setFollowupCommonCore,
  type CommonRepo,
  type CommonResult,
  type MakeSamplesResult,
  type SampleSubContext,
  type SamplesRepo,
} from "../followup-samples-core";
import { requireProfessor, type Professor } from "../read/auth";
import { LEAK_SUB_SELECT, leakSubSource } from "../read/leak-check";
import { must } from "../../supabase/must";

// S2 확인 질문 샘플 (followup-samples-core). 쓰기 순서는 shared.ts 머리말.

/** [샘플 만들기]: 예시 답안 1번 + 확인 질문 최대 3번 부른다. 질문만 followup_samples에 넣는다 (예시 답안은 응답으로만). */
export async function makeFollowupSamples(input: { subquestionId: unknown }): Promise<MakeSamplesResult> {
  const professor = await requireProfessor();
  const call = createClaudeCall(createAdminClient());
  return makeFollowupSamplesCore(input, samplesRepo(professor), {
    examplePrompt: CURRENT_EXAMPLE_ANSWER_PROMPT,
    followupPrompt: CURRENT_FOLLOWUP_PROMPT,
    makeExamples: (inp, scope) => makeExampleAnswers(inp, scope, { call }),
    generate: (inp, scope) => generateFollowupQuestion(inp, scope, { call }),
  });
}

/** 샘플을 공통 질문으로 고르거나 뺀다. */
export async function setFollowupCommon(input: { sampleId: unknown; isCommon: unknown }): Promise<CommonResult> {
  return setFollowupCommonCore(input, commonRepo(await requireProfessor()));
}

/** 확인은 교수의 로그인 정보로(RLS: 자기 시험의 소문항만), 넣기는 서버 열쇠로. 잠금은 DB(lock_exam_content)가 다시 본다. */
function samplesRepo(professor: Professor): SamplesRepo {
  const db = professor.client;
  return {
    async findSub(subquestionId) {
      const sub = must(
        await db
          .from("subquestions")
          .select(`${LEAK_SUB_SELECT}, char_limit, questions (position, passage, exam_id, exams (status, rulebooks (rules)))` as const)
          .eq("id", subquestionId)
          .maybeSingle(),
      );
      if (!sub?.questions?.exams) return null;
      return {
        examId: sub.questions.exam_id,
        examStatus: sub.questions.exams.status,
        sub: leakSubSource(sub.questions.position, sub),
        passage: sub.questions.passage,
        charLimit: sub.char_limit,
        rules: (sub.questions.exams.rulebooks as unknown as { rules: SampleSubContext["rules"] }).rules,
      };
    },
    async insertSample(subquestionId, row) {
      const { data, error } = await createAdminClient()
        .from("followup_samples")
        .insert({ subquestion_id: subquestionId, kind: row.kind, body: row.body, is_common: false })
        .select("id")
        .single();
      if (!error) return data.id;
      if (isContentLocked(error)) return "locked";
      throw error;
    },
  };
}

function commonRepo(professor: Professor): CommonRepo {
  const db = professor.client;
  return {
    async findSample(sampleId) {
      const sample = must(
        await db.from("followup_samples").select("is_common, subquestion_id, subquestions (questions (exams (status)))").eq("id", sampleId).maybeSingle(),
      );
      const status = sample?.subquestions?.questions?.exams?.status;
      if (!sample || !status) return null;
      const { count, error } = await db
        .from("followup_samples")
        .select("id", { count: "exact", head: true })
        .eq("subquestion_id", sample.subquestion_id)
        .eq("is_common", true);
      if (error) throw error;
      return { examStatus: status, isCommon: sample.is_common, commonCount: count ?? 0 };
    },
    async setCommon(sampleId, isCommon) {
      const { error } = await createAdminClient().from("followup_samples").update({ is_common: isCommon }).eq("id", sampleId);
      if (!error) return "ok";
      if (isContentLocked(error)) return "locked";
      throw error;
    },
  };
}
