import "server-only";

import { must } from "../../supabase/must";
import type { FollowupSampleRow } from "../followup-samples-core";
import type { Professor } from "./auth";

/** S2 확인 질문 샘플 (followup-samples-core). 시험의 소문항마다 샘플(공통 질문 포함), 넣은 순서. */
export async function getFollowupSamples(professor: Professor, examId: number): Promise<FollowupSampleRow[]> {
  const data = must(
    await professor.client
      .from("followup_samples")
      .select("id, subquestion_id, kind, body, is_common, subquestions!inner (questions!inner (exam_id))")
      .eq("subquestions.questions.exam_id", examId)
      .order("id"),
  );
  return data.map((f) => ({ id: f.id, subquestionId: f.subquestion_id, kind: f.kind, body: f.body, isCommon: f.is_common }));
}
