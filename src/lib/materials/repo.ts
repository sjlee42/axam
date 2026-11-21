// 강의자료 글자 읽기 (material_pages.body). 서버 열쇠 클라이언트를 받아서 쓴다. 시험 AI에게 보내려고 읽고, 브라우저로는 나가지 않는다.
// 쓰는 곳: 학생 질문(student/ask-repo), [번역 만들기]의 개념어 대응표 뽑기(professor/write/translation.ts), 개발 스크립트(scripts/dev_copy_exam_ready.ts).
// server-only·next/*·"@/" 경로를 쓰지 않는다 (스크립트도 부른다).
//
// 글자가 덜 옮겨진 자료(body null)나 쪽이 빠진 자료는 실패로 던진다. 시험 AI가 자료 없이·일부만 보고 답하지 않게 한다.
// PostgREST는 한 번에 1,000줄까지만 돌려주고 넘친 줄은 말없이 뺀다. 나눠 읽고, 읽은 줄 수가 쪽 수와 다르면 실패다.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { MaterialDoc } from "../exam-ai/materials";
import { materialTitle, materialUnit } from "../student/common";
import type { Database } from "../supabase/database.types";

type Db = SupabaseClient<Database>;

/** 한 번에 읽는 줄 수 (PostgREST 기본 최대 1,000줄 이하). */
const PAGE_ROWS = 1000;

/**
 * 자료 하나의 쪽 줄, 쪽 번호 순 (body null = 아직 안 옮김). pageCount는 쪽 수(material_pages count)로,
 * 읽은 줄 수와 쪽 번호 1..n이 맞는지 본다. 안 맞으면 던진다. 교수의 [글자 보기]도 이 함수로 읽는다.
 */
export async function readMaterialPageRows(db: Db, materialId: number, pageCount: number): Promise<{ page: number; body: string | null }[]> {
  const rows: { page_no: number; body: string | null }[] = [];
  for (let from = 0; from < pageCount; from += PAGE_ROWS) {
    const { data, error } = await db
      .from("material_pages")
      .select("page_no, body")
      .eq("material_id", materialId)
      .order("page_no")
      .range(from, Math.min(from + PAGE_ROWS, pageCount) - 1);
    if (error) throw new Error(`material_pages lookup failed (material ${materialId}): ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE_ROWS) break;
  }
  if (rows.length !== pageCount) throw new Error(`material ${materialId}: read ${rows.length} pages, expected ${pageCount}`);
  return rows.map((r, i) => {
    if (r.page_no !== i + 1) throw new Error(`material ${materialId}: page ${i + 1} missing`);
    return { page: r.page_no, body: r.body };
  });
}

/** 시험 AI에게 줄 쪽 글자. 아직 옮기지 않은 쪽이 하나라도 있으면 던진다 (자료 없이·일부만 보고 답하지 않는다). */
export async function loadMaterialPages(db: Db, materialId: number, pageCount: number): Promise<{ page: number; body: string }[]> {
  return (await readMaterialPageRows(db, materialId, pageCount)).map((r) => {
    if (r.body === null) throw new Error(`material ${materialId}: page ${r.page} not converted`);
    return { page: r.page, body: r.body };
  });
}

/** 시험의 자료 목록 (글자 없이): 이름·단위·쪽 수. */
export async function listMaterialHeads(db: Db, examId: number): Promise<{ materialId: number; title: string; unit: MaterialDoc["unit"]; pageCount: number }[]> {
  const { data, error } = await db.from("materials").select("id, file_name, source_type, material_pages (count)").eq("exam_id", examId).order("id");
  if (error) throw new Error(`materials lookup failed: ${error.message}`);
  return data.map((m) => ({
    materialId: m.id,
    title: materialTitle(m.file_name),
    unit: materialUnit(m.source_type),
    pageCount: (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0,
  }));
}

/** 시험 하나의 강의자료 글자 전부. */
export async function loadMaterialDocs(db: Db, examId: number): Promise<MaterialDoc[]> {
  const heads = await listMaterialHeads(db, examId);
  return Promise.all(
    heads.map(async (m) => ({ materialId: m.materialId, title: m.title, unit: m.unit, pages: await loadMaterialPages(db, m.materialId, m.pageCount) })),
  );
}
