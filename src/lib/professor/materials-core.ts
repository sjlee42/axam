// 강의자료 올리기·등록·지우기 (FRD 4절 "근거 자료 올리기", 약속_강의자료글자). next/*·server-only에 기대지 않는다.
// pdf 쪽 글자 변환은 material-convert-core.ts.
//
// 받는 형식: pdf, md, html, ipynb. 원본은 Storage에 그대로 두고, 시험 AI는 옮겨 둔 쪽 글자(material_pages.body)를 읽는다.
// 올리기: ① 서버가 Storage에 올릴 자리와 한 번 쓰는 올리기 표(서명)를 만든다 → ② 브라우저가 파일을 그 자리로 바로 올린다
//        → ③ 서버가 받은 파일을 다시 읽어 형식을 바이트로 확인하고 materials·material_pages 줄을 넣는다.
//        pdf는 쪽마다 글자 없는(body null) 줄을 넣고 끝난다. 글자는 변환(material-convert-core의 convertMaterialCore)이 채운다.
//        md·html은 여기서 절로 나눠 글자까지 넣는다 (AI 없음, heading-split).
//        ipynb는 마크다운으로 바꾼 뒤(notebook-markdown) md와 똑같이 절로 나눈다.
// 브라우저가 서버를 거치지 않고 올리는 이유: 서버 요청 본문은 크기 한도가 있다(Vercel 약 4.5MB). 강의자료 PDF는 그보다 크다.
// 버킷은 비공개이고 정책이 없다. 서명 없이는 아무도 올리거나 읽을 수 없다.
//
// - 같은 자리에 덮어쓰지 않는다(데이터구조 "PDF는 덮어쓰지 않기"). 자리는 시험 번호 + 난수 이름 + 서버가 확인한 확장자다.
// - 작성 중에만 올리고, 옮기고, 지운다 (준비 완료 뒤에는 DB가 잠근다). 지우면 줄만 지우고 파일은 남긴다.
// - 브라우저가 알려 준 이름·크기는 ①에서 미리 거르는 데만 쓴다. ③에서 받은 바이트로 다시 본다.
// 화면(materials-section.tsx)도 이 파일을 불러 쓴다. exam-ai는 부르지 않는다 (Claude 호출 코드가 브라우저로 가지 않게).
import type { ExamStatus } from "../db-enums";
import { isPositiveInt } from "../ids";
import { HEADING_SPLIT_VERSION, splitHtml, splitMarkdown } from "./heading-split";
import { NOTEBOOK_MARKDOWN_VERSION, notebookToMarkdown } from "./notebook-markdown";

/** Storage의 비공개 버킷 (마이그레이션 init_schema). */
export const MATERIALS_BUCKET = "materials";

export const MATERIAL_KINDS = ["lecture", "textbook", "other"] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

/** 원본 형식 (materials.source_type). 확장자와 같은 낱말이다. */
export const SOURCE_TYPES = ["pdf", "md", "html", "ipynb"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** DB의 source_type(타입은 string)을 좁힌다. check가 SOURCE_TYPES만 받으므로 그 밖의 값은 DB가 깨진 것이다. */
export function parseSourceType(value: string): SourceType {
  if (!(SOURCE_TYPES as readonly string[]).includes(value)) throw new Error(`unknown materials.source_type: ${value}`);
  return value as SourceType;
}

const MiB = 1024 * 1024;

/**
 * 한도 (약속 4절).
 * - pdf 파일 하나 50MiB: Supabase Storage가 파일 하나에 받는 최대 크기와 같다 (axam-dev에서 50MiB는 받고 그보다 크면 413, 11.21 확인).
 * - 시험 합계 pdf 300쪽: 쪽마다 Claude가 옮긴다. 시험 AI는 옮긴 글자 전부를 한 요청에 넣는다 (FRD 1절 "전체 문맥").
 * - md·html·ipynb 파일 하나 1MiB, 시험 합계 3MiB: 절 수로는 크기가 묶이지 않아 바이트로 묶는다.
 */
export const MATERIAL_LIMITS = { fileName: 200, pdfBytes: 50 * MiB, pdfTotalPages: 300, textBytes: 1 * MiB, textTotalBytes: 3 * MiB } as const;

const isText = (t: SourceType) => t !== "pdf";

const PATH_RE = /^exams\/(\d+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(pdf|md|html|ipynb)$/;

export function materialPath(examId: number, uuid: string, sourceType: SourceType): string {
  return `exams/${examId}/${uuid}.${sourceType}`;
}

/** 이 시험의 자리이고, 확장자가 파일 이름의 형식과 같은지 (브라우저가 돌려준 자리를 믿지 않는다). */
export function isMaterialPathOf(examId: number, path: unknown, sourceType: SourceType): path is string {
  if (typeof path !== "string") return false;
  const m = PATH_RE.exec(path);
  return m !== null && Number(m[1]) === examId && m[3] === sourceType;
}

/** 파일 이름: 경로 글자를 지우고, .pdf·.md·.html·.ipynb로 끝나야 한다. 형식은 확장자로 정한다 (내용은 ③에서 바이트로 본다). */
export function parseFileName(name: unknown): { fileName: string; sourceType: SourceType } | null {
  if (typeof name !== "string") return null;
  const base = name.split(/[\\/]/).pop()!.trim();
  const ext = /\.(pdf|md|html|ipynb)$/i.exec(base)?.[1].toLowerCase() as SourceType | undefined;
  if (base.length === 0 || base.length > MATERIAL_LIMITS.fileName || !ext) return null;
  return { fileName: base, sourceType: ext };
}

export type FileCheck = { ok: true; text: string | null } | { ok: false; reason: "bad_format" | "not_utf8" };

/**
 * 받은 바이트가 그 형식인지. pdf는 %PDF-로 시작해야 한다 (쪽 수는 따로 센다).
 * md·html·ipynb는 NUL 바이트가 없고 UTF-8로 엄격히 읽혀야 한다 (BOM은 뗀다). %PDF-로 시작하면 이름만 바꾼 pdf라 거절한다.
 */
export function checkFile(sourceType: SourceType, bytes: Uint8Array): FileCheck {
  const isPdf = new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-";
  if (sourceType === "pdf") return isPdf ? { ok: true, text: null } : { ok: false, reason: "bad_format" };
  if (isPdf || bytes.includes(0)) return { ok: false, reason: "bad_format" };
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, reason: "not_utf8" };
  }
}

/** 글자 형식(md·html·ipynb)의 글자를 절로 나눈다 (등록 때 한 번). ipynb가 노트북으로 읽히지 않으면 null. */
export function splitSections(sourceType: Exclude<SourceType, "pdf">, text: string): string[] | null {
  if (sourceType === "md") return splitMarkdown(text);
  if (sourceType === "html") return splitHtml(text);
  const markdown = notebookToMarkdown(text);
  return markdown === null ? null : splitMarkdown(markdown);
}

/** 등록 때 converted_by에 적는 값 (pdf는 변환이 채운다). */
const textConvertedBy = (sourceType: Exclude<SourceType, "pdf">) =>
  sourceType === "ipynb" ? `${NOTEBOOK_MARKDOWN_VERSION}+${HEADING_SPLIT_VERSION}` : HEADING_SPLIT_VERSION;

export type MaterialRow = { id: number; fileName: string; kind: MaterialKind; sourceType: SourceType; pages: number; bytes: number | null };

export type NewMaterial = {
  examId: number;
  kind: MaterialKind;
  sourceType: SourceType;
  fileName: string;
  path: string;
  /** 쪽(절) 1..n의 글자. pdf는 모두 null(아직 안 옮김), md·html은 절 글자. */
  bodies: (string | null)[];
  /** md·html은 HEADING_SPLIT_VERSION, ipynb는 NOTEBOOK_MARKDOWN_VERSION+HEADING_SPLIT_VERSION, pdf는 null (변환이 채운다). */
  convertedBy: string | null;
};

export type MaterialsRepo = {
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  /** 이 시험의 강의자료 (교수의 로그인 정보로). bytes는 Storage에 적힌 크기 (모르면 null). */
  listMaterials(examId: number): Promise<MaterialRow[]>;
  createUploadUrl(path: string): Promise<{ token: string }>;
  /** Storage에서 받은 파일. 없으면 null. */
  download(path: string): Promise<Uint8Array | null>;
  /** 이미 줄이 있는 자리인지 (같은 파일을 두 번 등록하지 않게). */
  isRegistered(path: string): Promise<boolean>;
  insertMaterial(row: NewMaterial): Promise<number>;
  /** 이 시험의 자료면 지우고 true, 없으면 false (한 번의 쿼리로 확인과 삭제). */
  deleteMaterial(examId: number, materialId: number): Promise<boolean>;
};

export type PrepareResult = { ok: true; path: string; token: string } | { ok: false; reason: "invalid" | "not_found" | "locked" | "too_large" };
export type RegisterResult =
  | { ok: true; materialId: number; sourceType: SourceType; pages: number }
  | { ok: false; reason: "invalid" | "not_found" | "locked" | "not_uploaded" | "bad_format" | "not_utf8" | "too_many_pages" | "too_large" | "duplicate" };

const textBytes = (rows: MaterialRow[]) => rows.filter((m) => isText(m.sourceType)).reduce((sum, m) => sum + (m.bytes ?? 0), 0);
const pdfPages = (rows: MaterialRow[]) => rows.filter((m) => m.sourceType === "pdf").reduce((sum, m) => sum + m.pages, 0);

/** 크기 한도를 넘는지 (파일 하나, md·html은 시험 합계도). */
function overSize(sourceType: SourceType, bytes: number, existing: MaterialRow[]): boolean {
  if (sourceType === "pdf") return bytes > MATERIAL_LIMITS.pdfBytes;
  return bytes > MATERIAL_LIMITS.textBytes || textBytes(existing) + bytes > MATERIAL_LIMITS.textTotalBytes;
}

/** ① 올릴 자리 만들기. 크기는 브라우저가 알려 준 값으로 미리 걸러 낸다 (진짜 크기는 ③에서 다시 본다). */
export async function prepareUploadCore(
  input: { examId: unknown; fileName: unknown; size: unknown },
  repo: MaterialsRepo,
  uuid: () => string,
): Promise<PrepareResult> {
  const name = input ? parseFileName(input.fileName) : null;
  if (!input || !isPositiveInt(input.examId) || !name || !isPositiveInt(input.size)) return { ok: false, reason: "invalid" };
  const exam = await repo.findExam(input.examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "draft") return { ok: false, reason: "locked" };
  if (overSize(name.sourceType, input.size, await repo.listMaterials(input.examId))) return { ok: false, reason: "too_large" };
  const path = materialPath(input.examId, uuid(), name.sourceType);
  const { token } = await repo.createUploadUrl(path);
  return { ok: true, path, token };
}

/** ③ 올린 파일 확인하고 줄 넣기. countPages는 PDF를 열어 쪽 수를 센다 (열지 못하면 null). */
export async function registerMaterialCore(
  input: { examId: unknown; path: unknown; fileName: unknown; kind: unknown },
  repo: MaterialsRepo,
  countPages: (pdf: Uint8Array) => Promise<number | null>,
): Promise<RegisterResult> {
  if (!input || !isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  const examId = input.examId;
  const name = parseFileName(input.fileName);
  if (!name || !isMaterialPathOf(examId, input.path, name.sourceType)) return { ok: false, reason: "invalid" };
  if (typeof input.kind !== "string" || !MATERIAL_KINDS.includes(input.kind as MaterialKind)) return { ok: false, reason: "invalid" };
  const { fileName, sourceType } = name;
  const path = input.path;

  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "draft") return { ok: false, reason: "locked" };

  // 받기가 가장 오래 걸린다 (방금 올린 파일은 처음 읽을 때 0.5초 남짓 + 크기만큼). 시험이 이 교수의 것인지 본 뒤,
  // 남은 확인 두 개는 받는 동안 같이 한다. 거절 순서는 그대로다 (이미 등록 → 안 올라옴 → 형식 → 쪽·크기 한도).
  const [registered, bytes, existing] = await Promise.all([repo.isRegistered(path), repo.download(path), repo.listMaterials(examId)]);
  if (registered) return { ok: false, reason: "duplicate" };
  if (!bytes) return { ok: false, reason: "not_uploaded" };
  const file = checkFile(sourceType, bytes);
  if (!file.ok) return file;

  let bodies: (string | null)[];
  if (file.text === null) {
    const pages = await countPages(bytes);
    if (pages === null || pages === 0) return { ok: false, reason: "bad_format" };
    if (pdfPages(existing) + pages > MATERIAL_LIMITS.pdfTotalPages) return { ok: false, reason: "too_many_pages" };
    bodies = Array.from({ length: pages }, () => null);
  } else {
    const sections = splitSections(sourceType as Exclude<SourceType, "pdf">, file.text);
    // 노트북으로 읽히지 않는 ipynb, 글자가 하나도 없는 파일 (빈 파일, script·style만 있는 html, 빈 노트북)
    if (sections === null || sections.length === 0) return { ok: false, reason: "bad_format" };
    bodies = sections;
  }
  if (overSize(sourceType, bytes.byteLength, existing)) return { ok: false, reason: "too_large" };

  const kind = input.kind as MaterialKind;
  const convertedBy = sourceType === "pdf" ? null : textConvertedBy(sourceType);
  const materialId = await repo.insertMaterial({ examId, kind, sourceType, fileName, path, bodies, convertedBy });
  return { ok: true, materialId, sourceType, pages: bodies.length };
}

export async function deleteMaterialCore(input: { examId: unknown; materialId: unknown }, repo: MaterialsRepo): Promise<{ ok: true } | { ok: false; reason: "invalid" | "not_found" | "locked" }> {
  if (!input || !isPositiveInt(input.examId) || !isPositiveInt(input.materialId)) return { ok: false, reason: "invalid" };
  const exam = await repo.findExam(input.examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "draft") return { ok: false, reason: "locked" };
  const deleted = await repo.deleteMaterial(input.examId, input.materialId);
  return deleted ? { ok: true } : { ok: false, reason: "not_found" };
}
