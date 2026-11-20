// 시드 시험(대체 문항 페이브릿지)을 읽는다. 번역·확인 질문 견본 스크립트가 같이 쓴다.
// (exam_ai_eval.ts 안에도 시험 AI용 읽기가 있다. 그쪽은 앱의 ask-repo 모양에 맞춘 것이라 그대로 뒀다.)
import { createClient } from "@supabase/supabase-js";

import type { Bundle, BundleRules, MaterialDoc } from "../../src/lib/exam-ai/judge";
import type { FollowupKind } from "../../src/lib/exam-ai/followup";
import { byPosition, materialTitle } from "../../src/lib/student/common";
import type { Database } from "../../src/lib/supabase/database.types";

export const SEED_TITLE = "[개발] 시범 시험 (대체 문항: 페이브릿지)";
export type Db = ReturnType<typeof createClient<Database>>;

export function connect(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY is not set (--env-file=.env.local)");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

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
  const { data: exams, error } = await db.from("exams").select("id, rulebooks (rules)").eq("title", SEED_TITLE);
  if (error) throw new Error(`exams lookup failed: ${error.message}`);
  if (!exams || exams.length !== 1) throw new Error(`expected 1 seed exam, found ${exams?.length ?? 0}`);
  const examId = exams[0].id;
  const rules = (exams[0].rulebooks as unknown as { rules: Partial<Record<Bundle, BundleRules>> }).rules;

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

/** 근거 자료 PDF (Storage에서). 큰 파일이라 필요한 스크립트만 부른다. */
export async function loadMaterials(db: Db, examId: number): Promise<MaterialDoc[]> {
  const materials = await db.from("materials").select("id, file_name, storage_path, material_pages (count)").eq("exam_id", examId).order("id");
  if (materials.error) throw new Error(`materials lookup failed: ${materials.error.message}`);
  const docs: MaterialDoc[] = [];
  for (const m of materials.data) {
    const pageCount = (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0;
    const { data: blob, error } = await db.storage.from("materials").download(m.storage_path);
    if (error) throw new Error(`materials download failed (${m.storage_path}): ${error.message}`);
    docs.push({ materialId: m.id, title: materialTitle(m.file_name), pdfBase64: Buffer.from(await blob.arrayBuffer()).toString("base64"), pageCount });
  }
  if (docs.length === 0) throw new Error("seed exam has no materials (scripts/dev_upload_material.ts)");
  return docs;
}

export const stampOf = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};
