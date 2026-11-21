// 개발용 시드 사이: seed.sql이 만든 시드 시험의 근거 자료 PDF를 Storage(materials 칸)에 올린다.
// 순서: seed.sql → 이 스크립트 → 변환(교수 설정 화면을 열면 convert 경로가 쪽 글자를 채운다) → dev_open.sql
//
// 실행: pnpm exec tsx --env-file=.env.local scripts/dev_upload_material.ts <PDF 경로>
//   * PDF는 저장소에 넣지 않는다 (강의자료). 경로를 인자로 받는다.
//   * 시험이 작성 중일 때만 올린다. 이미 올라가 있으면 덮어쓰지 않고 멈춘다.
//   * 서버 열쇠(SUPABASE_SECRET_KEY)를 쓴다. 앱 코드가 아니라 개발자가 손으로 돌리는 스크립트라 서버 열쇠를 쓰는 두 곳(학생 모듈·교수 쓰기 모듈)과 따로 둔다.
//     열쇠 값은 어디에도 찍지 않는다.

import { readFileSync } from "node:fs";

import { countPdfPages } from "../src/lib/professor/pdf-pages";
import { connect, SEED_TITLE } from "./lib/common";

const EXPECTED_PAGES = 62; // seed.sql의 material_pages 수

async function main() {
  const pdfPath = process.argv[2];
  if (!pdfPath) throw new Error("usage: dev_upload_material.ts <PDF 경로>");

  const db = connect();

  const pdf = readFileSync(pdfPath);
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error(`${pdfPath} is not a PDF`);
  // 앱이 올릴 때와 같은 방법으로 쪽 수를 센다. 시드의 쪽 수와 다르면 다른 파일이다.
  const pages = (await countPdfPages(pdf)) ?? 0;
  if (pages !== EXPECTED_PAGES) throw new Error(`PDF has ${pages} pages, seed expects ${EXPECTED_PAGES}`);

  const { data: exams, error: examError } = await db
    .from("exams")
    .select("id, status, materials (id, storage_path)")
    .eq("title", SEED_TITLE);
  if (examError) throw examError;
  if (!exams || exams.length !== 1) throw new Error(`expected 1 seed exam, found ${exams?.length ?? 0} (run seed.sql first)`);

  const exam = exams[0];
  if (exam.status !== "draft") throw new Error(`seed exam ${exam.id} is ${exam.status}, expected draft`);
  if (exam.materials.length !== 1) throw new Error(`seed exam ${exam.id} has ${exam.materials.length} materials, expected 1`);

  const path = exam.materials[0].storage_path;
  const { error: uploadError } = await db.storage
    .from("materials")
    .upload(path, pdf, { contentType: "application/pdf", upsert: false });
  if (uploadError) throw new Error(`upload to materials/${path} failed: ${uploadError.message}`);

  console.log(`uploaded ${pdf.length} bytes (${pages} pages) to materials/${path}. 다음: /prof/exams/${exam.id}/setup 을 열어 변환 → dev_open.sql`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
