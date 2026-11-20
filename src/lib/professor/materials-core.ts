// 근거 자료 PDF 올리기 (구현순서 C-2, FRD 4절 "근거 자료 올리기"). next/*·server-only에 기대지 않는다.
//
// 순서: ① 서버가 Storage에 올릴 자리와 한 번 쓰는 올리기 표(서명)를 만든다 → ② 브라우저가 PDF를 그 자리로 바로 올린다
//       → ③ 서버가 받은 파일을 읽어 PDF인지, 몇 쪽인지 확인하고 materials·material_pages 줄을 넣는다.
// 브라우저가 서버를 거치지 않고 올리는 이유: 서버 요청 본문은 크기 한도가 있다(Vercel 약 4.5MB). 강의자료 PDF는 그보다 크다.
// 버킷은 비공개이고 정책이 없다. 서명 없이는 아무도 올리거나 읽을 수 없다.
//
// - 같은 자리에 덮어쓰지 않는다(데이터구조 "PDF는 덮어쓰지 않기"). 자리는 시험 번호 + 난수 이름이다.
// - 작성 중에만 올리고 지운다 (준비 완료 뒤에는 DB가 잠근다). 지우면 줄만 지우고 파일은 남긴다.
// - 한도 (Claude API PDF, 2026-11 공식 문서): 요청 하나에 128MB, PDF를 합쳐 100쪽(1M 토큰 미만 문맥).
//   시험 AI는 한 시험의 근거 자료를 전부 한 요청에 넣으므로(FRD 1절 "전체 문맥") 시험마다 합쳐서 본다.
//   base64로 보내면 1.33배가 되므로 시험 합계 90MB까지 받는다. 넘는 과목은 도구 검색 단계(FRD 1절 2단계)의 몫이다.
import type { Database } from "../supabase/database.types";
import { isPositiveInt } from "../ids";

type ExamStatus = Database["public"]["Enums"]["exam_status"];

/** Storage의 비공개 버킷 (마이그레이션 init_schema). */
export const MATERIALS_BUCKET = "materials";

export const MATERIAL_KINDS = ["lecture", "textbook", "other"] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

export const MATERIAL_LIMITS = { fileName: 200, totalPages: 100, totalBytes: 90 * 1024 * 1024 } as const;

const PATH_RE = /^exams\/(\d+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.pdf$/;

export function materialPath(examId: number, uuid: string): string {
  return `exams/${examId}/${uuid}.pdf`;
}

/** 이 시험의 자리인지 (브라우저가 돌려준 자리를 믿지 않는다). */
export function isMaterialPathOf(examId: number, path: unknown): path is string {
  if (typeof path !== "string") return false;
  const m = PATH_RE.exec(path);
  return m !== null && Number(m[1]) === examId;
}

/** 파일 이름: 경로 글자를 지우고, .pdf로 끝나야 한다. */
export function parseFileName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const base = name.split(/[\\/]/).pop()!.trim();
  if (base.length === 0 || base.length > MATERIAL_LIMITS.fileName || !/\.pdf$/i.test(base)) return null;
  return base;
}

export type MaterialRow = { id: number; fileName: string; kind: MaterialKind; pages: number; bytes: number | null };

export type MaterialsRepo = {
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  /** 이 시험의 근거 자료 (교수의 로그인 정보로). bytes는 Storage에 적힌 크기 (모르면 null). */
  listMaterials(examId: number): Promise<MaterialRow[]>;
  createUploadUrl(path: string): Promise<{ token: string }>;
  /** Storage에서 받은 파일. 없으면 null. */
  download(path: string): Promise<Uint8Array | null>;
  /** 이미 줄이 있는 자리인지 (같은 파일을 두 번 등록하지 않게). */
  isRegistered(path: string): Promise<boolean>;
  insertMaterial(row: { examId: number; kind: MaterialKind; fileName: string; path: string; pages: number }): Promise<number>;
  deleteMaterial(materialId: number): Promise<void>;
};

export type PrepareResult = { ok: true; path: string; token: string } | { ok: false; reason: "invalid" | "not_found" | "locked" | "too_large" };
export type RegisterResult =
  | { ok: true; materialId: number; pages: number }
  | { ok: false; reason: "invalid" | "not_found" | "locked" | "not_uploaded" | "not_pdf" | "too_many_pages" | "too_large" | "duplicate" };

const totalBytes = (rows: MaterialRow[]) => rows.reduce((sum, m) => sum + (m.bytes ?? 0), 0);

/** ① 올릴 자리 만들기. 크기는 브라우저가 알려 준 값으로 미리 걸러 낸다 (진짜 크기는 ③에서 다시 본다). */
export async function prepareUploadCore(
  input: { examId: unknown; fileName: unknown; size: unknown },
  repo: MaterialsRepo,
  uuid: () => string,
): Promise<PrepareResult> {
  if (!input || !isPositiveInt(input.examId) || !parseFileName(input.fileName) || !isPositiveInt(input.size)) return { ok: false, reason: "invalid" };
  const exam = await repo.findExam(input.examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "draft") return { ok: false, reason: "locked" };
  if (totalBytes(await repo.listMaterials(input.examId)) + input.size > MATERIAL_LIMITS.totalBytes) return { ok: false, reason: "too_large" };
  const path = materialPath(input.examId, uuid());
  const { token } = await repo.createUploadUrl(path);
  return { ok: true, path, token };
}

/** ③ 올린 파일 확인하고 줄 넣기. countPages는 PDF를 읽어 쪽 수를 센다 (읽지 못하면 null). */
export async function registerMaterialCore(
  input: { examId: unknown; path: unknown; fileName: unknown; kind: unknown },
  repo: MaterialsRepo,
  countPages: (pdf: Uint8Array) => Promise<number | null>,
): Promise<RegisterResult> {
  if (!input || !isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  const examId = input.examId;
  const fileName = parseFileName(input.fileName);
  if (!fileName || !isMaterialPathOf(examId, input.path)) return { ok: false, reason: "invalid" };
  if (typeof input.kind !== "string" || !MATERIAL_KINDS.includes(input.kind as MaterialKind)) return { ok: false, reason: "invalid" };
  const path = input.path;

  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "draft") return { ok: false, reason: "locked" };

  // 받기가 가장 오래 걸린다 (방금 올린 파일은 처음 읽을 때 0.5초 남짓 + 크기만큼). 시험이 이 교수의 것인지 본 뒤,
  // 남은 확인 두 개는 받는 동안 같이 한다. 거절 순서는 그대로다 (이미 등록 → 안 올라옴 → PDF 아님 → 쪽·크기 한도).
  const [registered, pdf, existing] = await Promise.all([repo.isRegistered(path), repo.download(path), repo.listMaterials(examId)]);
  if (registered) return { ok: false, reason: "duplicate" };
  if (!pdf) return { ok: false, reason: "not_uploaded" };
  if (new TextDecoder("latin1").decode(pdf.subarray(0, 5)) !== "%PDF-") return { ok: false, reason: "not_pdf" };
  const pages = await countPages(pdf);
  if (pages === null || pages === 0) return { ok: false, reason: "not_pdf" };

  if (existing.reduce((sum, m) => sum + m.pages, 0) + pages > MATERIAL_LIMITS.totalPages) return { ok: false, reason: "too_many_pages" };
  if (totalBytes(existing) + pdf.byteLength > MATERIAL_LIMITS.totalBytes) return { ok: false, reason: "too_large" };

  const materialId = await repo.insertMaterial({ examId, kind: input.kind as MaterialKind, fileName, path, pages });
  return { ok: true, materialId, pages };
}

export async function deleteMaterialCore(input: { examId: unknown; materialId: unknown }, repo: MaterialsRepo): Promise<{ ok: true } | { ok: false; reason: "invalid" | "not_found" | "locked" }> {
  if (!input || !isPositiveInt(input.examId) || !isPositiveInt(input.materialId)) return { ok: false, reason: "invalid" };
  const exam = await repo.findExam(input.examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "draft") return { ok: false, reason: "locked" };
  const materials = await repo.listMaterials(input.examId);
  if (!materials.some((m) => m.id === input.materialId)) return { ok: false, reason: "not_found" };
  await repo.deleteMaterial(input.materialId);
  return { ok: true };
}
