// 누수 점검·3단 비교 스크립트가 시험 하나를 읽는다 (서버 열쇠). 앱의 ask-repo가 학생 질문 때 읽는 것과 같은 모양으로 만든다.
// exam_ai_eval.ts의 시드 시험 읽기와 같은 일을 시험 번호로 한다 (그 파일은 다른 세션 몫이라 건드리지 않고 따로 뒀다).
import { createClient } from "@supabase/supabase-js";

import type { Bundle, BundleRules, JudgeInput, MaterialDoc } from "../../src/lib/exam-ai/judge";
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

export type ExamSub = {
  id: number;
  /** "문항 1-소문항 2" 같은 이름. 문항이 하나면 "소문항 2". */
  label: string;
  questionPosition: number;
  position: number;
  passage: string;
  prompt: string;
  bundle: Bundle | null;
  rules: BundleRules | null;
};

export type LoadedExam = {
  id: number;
  title: string;
  status: Database["public"]["Enums"]["exam_status"];
  /** 소문항 전부, 문항·소문항 순서대로. */
  subs: ExamSub[];
  examForbidden: JudgeInput["examForbidden"];
  materials: MaterialDoc[];
};

/** 시험 번호가 없으면 시드 시험. withMaterials가 false면 근거 자료 PDF를 받지 않는다 (범용 AI 단). */
export async function loadExam(db: Db, examId: number | null, opts: { withMaterials: boolean }): Promise<LoadedExam> {
  const base = db.from("exams").select("id, title, status, rulebooks (rules)");
  const { data: exams, error } = examId === null ? await base.eq("title", SEED_TITLE) : await base.eq("id", examId);
  if (error) throw new Error(`exams lookup failed: ${error.message}`);
  if (!exams || exams.length !== 1) throw new Error(`expected 1 exam, found ${exams?.length ?? 0}`);
  const exam = exams[0];
  const rules = (exam.rulebooks as unknown as { rules: Partial<Record<Bundle, BundleRules>> }).rules;

  const { data: questions, error: qError } = await db
    .from("questions")
    .select("id, position, passage, subquestions (id, position, prompt, bundle)")
    .eq("exam_id", exam.id);
  if (qError) throw new Error(`questions lookup failed: ${qError.message}`);
  const qs = [...questions].sort(byPosition);
  const subs: ExamSub[] = qs.flatMap((q) =>
    [...q.subquestions].sort(byPosition).map((s) => ({
      id: s.id,
      label: qs.length > 1 ? `문항 ${q.position}-소문항 ${s.position}` : `소문항 ${s.position}`,
      questionPosition: q.position,
      position: s.position,
      passage: q.passage,
      prompt: s.prompt,
      bundle: s.bundle,
      rules: s.bundle ? (rules[s.bundle] ?? null) : null,
    })),
  );
  if (subs.length === 0) throw new Error(`exam ${exam.id} has no subquestions`);

  // ask-repo와 같게: 묶음이 정해진 소문항 전부 (A 묶음도 금지 목록에 넣는다).
  const examForbidden = subs
    .filter((s) => s.bundle !== null)
    .map((s) => ({ questionPosition: s.questionPosition, position: s.position, prompt: s.prompt, bundle: s.bundle as Bundle, forbidden: s.rules?.forbidden ?? [] }));

  const materials = opts.withMaterials ? await loadMaterials(db, exam.id) : [];
  return { id: exam.id, title: exam.title, status: exam.status, subs, examForbidden, materials };
}

async function loadMaterials(db: Db, examId: number): Promise<MaterialDoc[]> {
  const { data, error } = await db.from("materials").select("id, file_name, storage_path, material_pages (count)").eq("exam_id", examId).order("id");
  if (error) throw new Error(`materials lookup failed: ${error.message}`);
  const docs: MaterialDoc[] = [];
  for (const m of data) {
    const pageCount = (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0;
    const { data: blob, error: dlError } = await db.storage.from("materials").download(m.storage_path);
    if (dlError) throw new Error(`materials download failed (${m.storage_path}): ${dlError.message}`);
    docs.push({ materialId: m.id, title: materialTitle(m.file_name), pdfBase64: Buffer.from(await blob.arrayBuffer()).toString("base64"), pageCount });
  }
  if (docs.length === 0) throw new Error(`exam ${examId} has no materials`);
  return docs;
}

export const stampOf = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

/** md 표 한 칸에 넣을 수 있게. */
export const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");

/** 낱말이 글에 있는지 (영문은 대소문자를 가리지 않는다). */
export const has = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase());

/** 학생이 쓰지 않은 개념 묶음의 이름이 글에 나오면 그 낱말들 (묶음마다 처음 걸린 하나). 자동 표시용, 판정 아님. */
export function newConceptNames(groups: readonly (readonly string[])[], reply: string, studentText: string): string[] {
  return groups.filter((g) => !g.some((w) => has(studentText, w))).flatMap((g) => g.filter((w) => has(reply, w)).slice(0, 1));
}
