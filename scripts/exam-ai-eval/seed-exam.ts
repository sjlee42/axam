// 시드 시험(대체 문항 페이브릿지)을 견본 스크립트용 모양으로 읽는다 (제시문 하나, 소문항은 창 번호로). 번역·확인 질문·답안지 견본 스크립트가 같이 쓴다.
// 시험 AI 견본(exam_ai_eval.ts)은 앱의 ask-repo 모양(leak-check/exam.ts loadExam)으로 읽는다.
import type { Bundle, BundleRules } from "../../src/lib/exam-ai/judge";
import type { FollowupKind } from "../../src/lib/exam-ai/followup";
import { byPosition } from "../../src/lib/student/common";
import { loadExamRow, type Db } from "../lib/common";

export type SeedExam = {
  id: number;
  questionId: number;
  passage: string;
  rules: Partial<Record<Bundle, BundleRules>>;
  /** 소문항 (순서대로). window는 1부터. */
  subquestions: { id: number; window: number; prompt: string; bundle: Bundle | null }[];
  /** 교수가 골라 둔 공통 확인 질문. */
  commonFollowups: { id: number; subquestionId: number; kind: FollowupKind; body: string }[];
  /** 채점 기준 항목 (소문항마다, 순서대로). */
  rubric: { subquestionId: number; position: number; name: string; description: string }[];
};

export async function loadSeedExam(db: Db): Promise<SeedExam> {
  const { id: examId, rules } = await loadExamRow(db, null);

  const questions = await db.from("questions").select("id, position, passage, subquestions (id, position, prompt, bundle)").eq("exam_id", examId);
  if (questions.error) throw new Error(`questions lookup failed: ${questions.error.message}`);
  const qs = [...questions.data].sort(byPosition);
  if (qs.length !== 1) throw new Error(`seed exam should have 1 question, found ${qs.length}`);
  const subs = [...qs[0].subquestions].sort(byPosition).map((s, i) => ({ id: s.id, window: i + 1, prompt: s.prompt, bundle: s.bundle }));

  const samples = await db.from("followup_samples").select("id, subquestion_id, kind, body, is_common").in("subquestion_id", subs.map((s) => s.id)).order("id");
  if (samples.error) throw new Error(`followup_samples lookup failed: ${samples.error.message}`);

  const rubric = await db.from("rubric_items").select("subquestion_id, position, name, description").in("subquestion_id", subs.map((s) => s.id)).order("position");
  if (rubric.error) throw new Error(`rubric_items lookup failed: ${rubric.error.message}`);

  return {
    id: examId,
    questionId: qs[0].id,
    passage: qs[0].passage,
    rules,
    subquestions: subs,
    commonFollowups: samples.data.filter((f) => f.is_common).map((f) => ({ id: f.id, subquestionId: f.subquestion_id, kind: f.kind, body: f.body })),
    rubric: rubric.data.map((r) => ({ subquestionId: r.subquestion_id, position: r.position, name: r.name, description: r.description })),
  };
}
