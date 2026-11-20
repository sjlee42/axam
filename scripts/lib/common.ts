// scripts 공통: 원격 DB 연결(서버 열쇠), Claude 클라이언트와 ai_calls 기록, 시드 시험 찾기, 근거 자료 받기, 결과 파일 이름의 시각.
// 실행은 pnpm exec tsx --env-file=.env.local scripts/<스크립트>.ts. 열쇠 값은 찍지 않는다.
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

import type { ClaudeDeps } from "../../src/lib/ai/claude";
import type { Bundle, BundleRules, MaterialDoc } from "../../src/lib/exam-ai/judge";
import { AI_TIMEOUT_MS } from "../../src/lib/rules";
import { materialTitle } from "../../src/lib/student/common";
import type { Database } from "../../src/lib/supabase/database.types";

/** seed.sql이 만든 개발용 시드 시험의 제목. 시험 번호를 주지 않은 스크립트는 이 시험을 쓴다. */
export const SEED_TITLE = "[개발] 시범 시험 (대체 문항: 페이브릿지)";

export type Db = ReturnType<typeof createClient<Database>>;

/** 서버 열쇠 클라이언트 (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY). */
export function connect(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY is not set (--env-file=.env.local)");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

/**
 * callClaude의 deps: 앱과 같은 설정의 Claude 클라이언트(시간 제한 AI_TIMEOUT_MS, SDK 재시도 없음)와 ai_calls 기록 한 줄.
 * 긴 호출은 요청에 timeoutMs를 준다.
 */
export function connectClaude(db: Db): ClaudeDeps {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set (--env-file=.env.local)");
  return {
    client: new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 0 }),
    log: async (row) => {
      const { error } = await db.from("ai_calls").insert(row);
      if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
    },
  };
}

export type ExamRow = {
  id: number;
  title: string;
  status: Database["public"]["Enums"]["exam_status"];
  rules: Partial<Record<Bundle, BundleRules>>;
};

/** 시험 한 줄과 그 규칙표. 시험 번호가 null이면 시드 시험(제목으로 찾는다). 정확히 하나가 아니면 멈춘다. */
export async function loadExamRow(db: Db, examId: number | null): Promise<ExamRow> {
  const base = db.from("exams").select("id, title, status, rulebooks (rules)");
  const { data: exams, error } = examId === null ? await base.eq("title", SEED_TITLE) : await base.eq("id", examId);
  if (error) throw new Error(`exams lookup failed: ${error.message}`);
  if (!exams || exams.length !== 1) throw new Error(`expected 1 ${examId === null ? "seed exam" : "exam"}, found ${exams?.length ?? 0}`);
  const exam = exams[0];
  return { id: exam.id, title: exam.title, status: exam.status, rules: (exam.rulebooks as unknown as { rules: Partial<Record<Bundle, BundleRules>> }).rules };
}

/** 근거 자료 PDF (Storage에서, 앱의 ask-repo와 같은 모양). 큰 파일이라 필요한 스크립트만 부른다. 하나도 없으면 멈춘다. */
export async function loadMaterials(db: Db, examId: number): Promise<MaterialDoc[]> {
  const { data, error } = await db.from("materials").select("id, file_name, storage_path, material_pages (count)").eq("exam_id", examId).order("id");
  if (error) throw new Error(`materials lookup failed: ${error.message}`);
  const docs: MaterialDoc[] = [];
  for (const m of data) {
    const pageCount = (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0;
    const { data: blob, error: dlError } = await db.storage.from("materials").download(m.storage_path);
    if (dlError) throw new Error(`materials download failed (${m.storage_path}): ${dlError.message}`);
    docs.push({ materialId: m.id, title: materialTitle(m.file_name), pdfBase64: Buffer.from(await blob.arrayBuffer()).toString("base64"), pageCount });
  }
  if (docs.length === 0) throw new Error(`exam ${examId} has no materials (seed exam: scripts/dev_upload_material.ts)`);
  return docs;
}

/** 결과 파일 이름에 넣는 이 컴퓨터의 시각 (2026-11-20_1405). */
export const stampOf = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

/** md 표 한 칸에 넣을 수 있게. */
export const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
