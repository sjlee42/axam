import "server-only";

import { randomUUID } from "node:crypto";

import { createClaudeCall } from "../../ai/server";
import { TRANSCRIBE_BATCH_PAGES, transcribeBatch } from "../../exam-ai/transcribe";
import { CONVERT_LEASE_SECONDS } from "../../rules";
import { createAdminClient } from "../../supabase/admin";
import { isContentLocked } from "../../db-errors";
import { convertMaterialCore, MaterialLockedError, type ConvertRepo, type ConvertResult } from "../material-convert-core";
import {
  deleteMaterialCore,
  MATERIALS_BUCKET,
  parseSourceType,
  prepareUploadCore,
  registerMaterialCore,
  type MaterialKind,
  type MaterialsRepo,
  type PrepareResult,
  type RegisterResult,
} from "../materials-core";
import { countPdfPages, openPdf } from "../pdf-pages";
import { requireProfessor, type Professor } from "../read/auth";
import { findVisibleExam } from "./shared";
import { must } from "../../supabase/must";

// 근거 자료(강의자료) 올리기·지우기·글자로 옮기기 (materials-core·material-convert-core). 쓰기 순서는 shared.ts 머리말.

/** Storage 목록 한 번에 읽는 줄 수 (시험 합계 300쪽·자료 수 상한보다 넉넉하다). */
export const STORAGE_LIST_LIMIT = 1000;

/** 근거 자료 ① 올릴 자리와 한 번 쓰는 서명. */
export async function prepareMaterialUpload(input: { examId: unknown; fileName: unknown; size: unknown }): Promise<PrepareResult> {
  return prepareUploadCore(input, materialsRepo(await requireProfessor()), randomUUID);
}

/** 근거 자료 ③ 올린 파일 확인하고 줄 넣기. */
export async function registerMaterial(input: { examId: unknown; path: unknown; fileName: unknown; kind: unknown }): Promise<RegisterResult> {
  return registerMaterialCore(input, materialsRepo(await requireProfessor()), countPdfPages);
}

export async function deleteMaterial(input: { examId: unknown; materialId: unknown }) {
  return deleteMaterialCore(input, materialsRepo(await requireProfessor()));
}

/**
 * 강의자료 PDF 변환 한 바퀴 (convert 경로가 부른다). 자료가 교수의 로그인 정보로 보이는지 먼저 보고, 쓰기는 서버 열쇠로 한다.
 * 그사이 시험이 준비 완료로 넘어가 잠금 트리거가 막으면 core가 locked로 돌려준다 (dbError가 MaterialLockedError로 바꾼다).
 */
export async function convertMaterial(input: { examId: unknown; materialId: unknown }): Promise<ConvertResult> {
  const professor = await requireProfessor();
  const call = createClaudeCall(createAdminClient());
  const examId = typeof input?.examId === "number" ? input.examId : 0;
  return convertMaterialCore(input, {
    repo: convertRepo(professor),
    openPdf,
    transcribe: (batch, timeoutMs) => transcribeBatch(batch, { examId }, { call, timeoutMs }),
    batchPages: TRANSCRIBE_BATCH_PAGES,
    now: () => Date.now(),
  });
}

/** DB 예외를 Error로 (PostgrestError는 Error가 아니라 message만 있다). 잠금 트리거의 예외는 MaterialLockedError로. */
function dbError(error: { message: string }): Error {
  return isContentLocked(error) ? new MaterialLockedError(error.message) : new Error(error.message);
}

/** 버킷의 파일 바이트. 없거나 못 읽으면 null (판단은 core가 한다). */
async function downloadMaterial(admin: ReturnType<typeof createAdminClient>, path: string): Promise<Uint8Array | null> {
  const { data, error } = await admin.storage.from(MATERIALS_BUCKET).download(path);
  if (error) return null;
  return new Uint8Array(await data.arrayBuffer());
}

function convertRepo(professor: Professor): ConvertRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findMaterial(examId, materialId) {
      const material = must(
        await db
          .from("materials")
          .select("source_type, file_name, storage_path, converted_by, convert_error, exams!inner (status)")
          .eq("id", materialId)
          .eq("exam_id", examId)
          .maybeSingle(),
        dbError,
      );
      if (!material) return null;
      return {
        examStatus: material.exams.status,
        sourceType: parseSourceType(material.source_type),
        fileName: material.file_name,
        path: material.storage_path,
        convertedBy: material.converted_by,
        convertError: material.convert_error,
      };
    },
    async acquireLease(materialId) {
      const now = new Date();
      const until = new Date(now.getTime() + CONVERT_LEASE_SECONDS * 1000).toISOString();
      const leased = must(
        await admin
          .from("materials")
          .update({ convert_lease_until: until })
          .eq("id", materialId)
          .or(`convert_lease_until.is.null,convert_lease_until.lt.${now.toISOString()}`)
          .select("id"),
        dbError,
      );
      return leased.length === 1;
    },
    async releaseLease(materialId) {
      must(await admin.from("materials").update({ convert_lease_until: null }).eq("id", materialId), dbError);
    },
    async pageState(materialId) {
      // PDF는 시험 합계 300쪽까지라 남은 쪽 목록이 한 번(1,000줄)에 든다
      const [total, pending] = await Promise.all([
        admin.from("material_pages").select("page_no", { count: "exact", head: true }).eq("material_id", materialId),
        admin.from("material_pages").select("page_no").eq("material_id", materialId).is("body", null).order("page_no"),
      ]);
      must(total, dbError);
      return { total: total.count ?? 0, pending: must(pending, dbError).map((p) => p.page_no) };
    },
    download: (path) => downloadMaterial(admin, path),
    async savePages(materialId, pages) {
      const results = await Promise.all(
        pages.map((p) => admin.from("material_pages").update({ body: p.body }).eq("material_id", materialId).eq("page_no", p.page).is("body", null)),
      );
      for (const r of results) must(r, dbError);
    },
    async finishRound(materialId, result) {
      must(await admin.from("materials").update({ convert_error: result.error, converted_by: result.convertedBy }).eq("id", materialId), dbError);
    },
  };
}

function materialsRepo(professor: Professor): MaterialsRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    findExam: (examId) => findVisibleExam(db, examId),
    async listMaterials(examId) {
      const rows = must(await db.from("materials").select("id, kind, source_type, file_name, storage_path, material_pages (count)").eq("exam_id", examId).order("id"));
      // 크기는 Storage에 적혀 있다. 버킷은 서버 열쇠로만 읽힌다 (시험이 이 교수의 것인지는 위에서 교수 로그인 정보로 봤다).
      const files = must(await admin.storage.from(MATERIALS_BUCKET).list(`exams/${examId}`, { limit: STORAGE_LIST_LIMIT }));
      const size = new Map(files.map((f) => [`exams/${examId}/${f.name}`, Number((f.metadata as { size?: number } | null)?.size ?? 0)]));
      return rows.map((m) => ({
        id: m.id,
        fileName: m.file_name,
        kind: m.kind as MaterialKind,
        sourceType: parseSourceType(m.source_type),
        pages: m.material_pages[0]?.count ?? 0,
        bytes: size.get(m.storage_path) ?? null,
      }));
    },
    async createUploadUrl(path) {
      const signed = must(await admin.storage.from(MATERIALS_BUCKET).createSignedUploadUrl(path));
      return { token: signed.token };
    },
    download: (path) => downloadMaterial(admin, path),
    async isRegistered(path) {
      return must(await admin.from("materials").select("id").eq("storage_path", path).maybeSingle()) !== null;
    },
    async insertMaterial(row) {
      const material = must(
        await admin
          .from("materials")
          .insert({ exam_id: row.examId, kind: row.kind, source_type: row.sourceType, file_name: row.fileName, storage_path: row.path, converted_by: row.convertedBy })
          .select("id")
          .single(),
      );
      // pdf는 body null(아직 안 옮김)로, md·html은 절 글자와 함께. page_no는 1..n
      const pages = row.bodies.map((body, i) => ({ material_id: material.id, page_no: i + 1, body }));
      const { error: pagesError } = await admin.from("material_pages").insert(pages);
      if (pagesError) {
        // 쪽 없는 강의자료가 남지 않게 되돌린다 (작성 중이라 지울 수 있다).
        await admin.from("materials").delete().eq("id", material.id);
        throw pagesError;
      }
      return material.id;
    },
    async deleteMaterial(examId, materialId) {
      const rows = must(await admin.from("materials").delete().eq("id", materialId).eq("exam_id", examId).select("id"));
      return rows.length > 0;
    },
  };
}
