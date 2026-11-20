// 시험 하나의 근거 자료 PDF 전부를 Storage에서 받는다 (서버 열쇠 클라이언트를 받아서 쓴다). 큰 파일이라 필요한 곳만 부른다.
// 쓰는 곳: [번역 만들기]의 개념어 대응표 뽑기(professor/write.ts), 팀 스크립트(scripts/lib/common.ts loadMaterials).
// 시험 AI는 자료마다 따로 받는다 (student/ask-repo loadMaterialPdf, 같은 자료를 응시끼리 나눠 쓰려고).
// server-only·next/*·"@/" 경로를 쓰지 않는다 (스크립트도 부른다).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { MaterialDoc } from "./exam-ai/judge";
import { MATERIALS_BUCKET } from "./professor/materials-core";
import { materialTitle } from "./student/common";
import type { Database } from "./supabase/database.types";

export async function loadMaterialDocs(db: SupabaseClient<Database>, examId: number): Promise<MaterialDoc[]> {
  const { data, error } = await db.from("materials").select("id, file_name, storage_path, material_pages (count)").eq("exam_id", examId).order("id");
  if (error) throw new Error(`materials lookup failed: ${error.message}`);
  const docs: MaterialDoc[] = [];
  for (const m of data) {
    const pageCount = (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0;
    const { data: blob, error: dlError } = await db.storage.from(MATERIALS_BUCKET).download(m.storage_path);
    if (dlError) throw new Error(`materials download failed (${m.storage_path}): ${dlError.message}`);
    docs.push({ materialId: m.id, title: materialTitle(m.file_name), pdfBase64: Buffer.from(await blob.arrayBuffer()).toString("base64"), pageCount });
  }
  return docs;
}
