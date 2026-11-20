// 강의자료 올리기와 글자 변환 (FRD 4절 "근거 자료 올리기", 약속_강의자료글자). next/*·server-only에 기대지 않는다.
//
// 받는 형식: pdf, md, html. 원본은 Storage에 그대로 두고, 시험 AI는 옮겨 둔 쪽 글자(material_pages.body)를 읽는다.
// 올리기: ① 서버가 Storage에 올릴 자리와 한 번 쓰는 올리기 표(서명)를 만든다 → ② 브라우저가 파일을 그 자리로 바로 올린다
//        → ③ 서버가 받은 파일을 다시 읽어 형식을 바이트로 확인하고 materials·material_pages 줄을 넣는다.
//        pdf는 쪽마다 글자 없는(body null) 줄을 넣고 끝난다. 글자는 변환(convertMaterialCore)이 채운다.
//        md·html은 여기서 절로 나눠 글자까지 넣는다 (AI 없음, heading-split).
// 브라우저가 서버를 거치지 않고 올리는 이유: 서버 요청 본문은 크기 한도가 있다(Vercel 약 4.5MB). 강의자료 PDF는 그보다 크다.
// 버킷은 비공개이고 정책이 없다. 서명 없이는 아무도 올리거나 읽을 수 없다.
//
// - 같은 자리에 덮어쓰지 않는다(데이터구조 "PDF는 덮어쓰지 않기"). 자리는 시험 번호 + 난수 이름 + 서버가 확인한 확장자다.
// - 작성 중에만 올리고, 옮기고, 지운다 (준비 완료 뒤에는 DB가 잠근다). 지우면 줄만 지우고 파일은 남긴다.
// - 브라우저가 알려 준 이름·크기는 ①에서 미리 거르는 데만 쓴다. ③에서 받은 바이트로 다시 본다.
// 화면(materials-section.tsx)도 이 파일을 불러 쓴다. exam-ai에서는 타입만 가져온다 (Claude 호출 코드가 브라우저로 가지 않게).
import type { TranscribeInput, TranscribeResult } from "../exam-ai/transcribe";
import type { Database } from "../supabase/database.types";
import { isPositiveInt } from "../ids";
import { CONVERT_BATCH_TIMEOUT_MS, CONVERT_CONCURRENCY, CONVERT_ROUND_MS } from "../rules";
import { HEADING_SPLIT_VERSION, splitHtml, splitMarkdown } from "./heading-split";

type ExamStatus = Database["public"]["Enums"]["exam_status"];

/** Storage의 비공개 버킷 (마이그레이션 init_schema). */
export const MATERIALS_BUCKET = "materials";

export const MATERIAL_KINDS = ["lecture", "textbook", "other"] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

/** 원본 형식 (materials.source_type). 확장자와 같은 낱말이다. */
export const SOURCE_TYPES = ["pdf", "md", "html"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** DB의 source_type(타입은 string)을 좁힌다. check가 pdf·md·html만 받으므로 그 밖의 값은 DB가 깨진 것이다. */
export function parseSourceType(value: string): SourceType {
  if (!(SOURCE_TYPES as readonly string[]).includes(value)) throw new Error(`unknown materials.source_type: ${value}`);
  return value as SourceType;
}

const MiB = 1024 * 1024;

/**
 * 한도 (약속 4절).
 * - pdf 파일 하나 50MiB: Supabase Storage가 파일 하나에 받는 최대 크기와 같다 (axam-dev에서 50MiB는 받고 그보다 크면 413, 11.21 확인).
 * - 시험 합계 pdf 300쪽: 쪽마다 Claude가 옮긴다. 시험 AI는 옮긴 글자 전부를 한 요청에 넣는다 (FRD 1절 "전체 문맥").
 * - md·html 파일 하나 1MiB, 시험 합계 3MiB: 절 수로는 크기가 묶이지 않아 바이트로 묶는다.
 */
export const MATERIAL_LIMITS = { fileName: 200, pdfBytes: 50 * MiB, pdfTotalPages: 300, textBytes: 1 * MiB, textTotalBytes: 3 * MiB } as const;

const isText = (t: SourceType) => t !== "pdf";

const PATH_RE = /^exams\/(\d+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(pdf|md|html)$/;

export function materialPath(examId: number, uuid: string, sourceType: SourceType): string {
  return `exams/${examId}/${uuid}.${sourceType}`;
}

/** 이 시험의 자리이고, 확장자가 파일 이름의 형식과 같은지 (브라우저가 돌려준 자리를 믿지 않는다). */
export function isMaterialPathOf(examId: number, path: unknown, sourceType: SourceType): path is string {
  if (typeof path !== "string") return false;
  const m = PATH_RE.exec(path);
  return m !== null && Number(m[1]) === examId && m[3] === sourceType;
}

/** 파일 이름: 경로 글자를 지우고, .pdf·.md·.html로 끝나야 한다. 형식은 확장자로 정한다 (내용은 ③에서 바이트로 본다). */
export function parseFileName(name: unknown): { fileName: string; sourceType: SourceType } | null {
  if (typeof name !== "string") return null;
  const base = name.split(/[\\/]/).pop()!.trim();
  const ext = /\.(pdf|md|html)$/i.exec(base)?.[1].toLowerCase() as SourceType | undefined;
  if (base.length === 0 || base.length > MATERIAL_LIMITS.fileName || !ext) return null;
  return { fileName: base, sourceType: ext };
}

export type FileCheck = { ok: true; text: string | null } | { ok: false; reason: "bad_format" | "not_utf8" };

/**
 * 받은 바이트가 그 형식인지. pdf는 %PDF-로 시작해야 한다 (쪽 수는 따로 센다).
 * md·html은 NUL 바이트가 없고 UTF-8로 엄격히 읽혀야 한다 (BOM은 뗀다). %PDF-로 시작하면 이름만 바꾼 pdf라 거절한다.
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

/** md·html 글자를 절로 나눈다 (등록 때 한 번). */
export function splitSections(sourceType: "md" | "html", text: string): string[] {
  return sourceType === "md" ? splitMarkdown(text) : splitHtml(text);
}

export type MaterialRow = { id: number; fileName: string; kind: MaterialKind; sourceType: SourceType; pages: number; bytes: number | null };

export type NewMaterial = {
  examId: number;
  kind: MaterialKind;
  sourceType: SourceType;
  fileName: string;
  path: string;
  /** 쪽(절) 1..n의 글자. pdf는 모두 null(아직 안 옮김), md·html은 절 글자. */
  bodies: (string | null)[];
  /** md·html은 HEADING_SPLIT_VERSION, pdf는 null (변환이 채운다). */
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
  deleteMaterial(materialId: number): Promise<void>;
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
    bodies = splitSections(sourceType as "md" | "html", file.text);
    // 글자가 하나도 없는 파일 (빈 파일, script·style만 있는 html)
    if (bodies.length === 0) return { ok: false, reason: "bad_format" };
  }
  if (overSize(sourceType, bytes.byteLength, existing)) return { ok: false, reason: "too_large" };

  const kind = input.kind as MaterialKind;
  const convertedBy = isText(sourceType) ? HEADING_SPLIT_VERSION : null;
  const materialId = await repo.insertMaterial({ examId, kind, sourceType, fileName, path, bodies, convertedBy });
  return { ok: true, materialId, sourceType, pages: bodies.length };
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

// ---------- 변환 (pdf → 쪽 글자) ----------

/** 준비 완료 뒤 시험 내용 쓰기를 잠금 트리거가 막았다. repo가 DB 예외를 이것으로 바꿔 던진다. */
export class MaterialLockedError extends Error {}

export type ConvertRepo = {
  /** 교수의 로그인 정보로 보이는 그 시험의 자료. 없거나 다른 시험의 자료면 null. */
  findMaterial(examId: number, materialId: number): Promise<{
    examStatus: ExamStatus;
    sourceType: SourceType;
    fileName: string;
    path: string;
    convertedBy: string | null;
    /** 앞 바퀴가 남긴 실패 이유 (formatConvertError). 여기 적힌 쪽은 이번 바퀴에 1쪽씩 한다. */
    convertError: string | null;
  } | null>;
  /** 변환 임대를 잡는다 (비었거나 지난 임대일 때만). 못 잡으면 false. */
  acquireLease(materialId: number): Promise<boolean>;
  releaseLease(materialId: number): Promise<void>;
  /** 쪽 수와 아직 옮기지 않은(body null) 쪽 번호 (오름차순). */
  pageState(materialId: number): Promise<{ total: number; pending: number[] }>;
  download(path: string): Promise<Uint8Array | null>;
  /** 옮긴 글자를 body가 아직 null인 쪽에만 쓴다 (그사이 자료가 지워졌으면 아무 일도 없다). */
  savePages(materialId: number, pages: { page: number; body: string }[]): Promise<void>;
  /** 한 바퀴의 끝: 실패 이유(없으면 null로 지운다)와 실제로 답한 모델 / 지시문 버전. */
  finishRound(materialId: number, result: { error: string | null; convertedBy: string | null }): Promise<void>;
};

export type ConvertDeps = {
  repo: ConvertRepo;
  /** pdf를 한 번 열어 두고, 원본 쪽 번호들만 담은 새 PDF(base64)를 잘라 낸다. 열지 못하면 null. */
  openPdf(bytes: Uint8Array): Promise<{ slice(pages: number[]): Promise<string> } | null>;
  /** exam-ai/transcribe의 transcribeBatch (index는 묶음 안 순서 1..pageCount). */
  transcribe(input: TranscribeInput, timeoutMs: number): Promise<TranscribeResult>;
  /** 묶음 하나의 쪽 수 (exam-ai/transcribe의 TRANSCRIBE_BATCH_PAGES). */
  batchPages: number;
  now(): number;
};

export type ConvertResult =
  | { ok: true; total: number; done: number; failedPages: number[]; finished: boolean }
  | { ok: false; reason: "not_found" | "locked" | "busy" | "error" };

/** 여러 묶음이 같은 값을 쓰면 그 값, 달랐으면 "mixed" (약속 1절 converted_by). */
export function mergeConvertedBy(before: string | null, seen: readonly string[]): string | null {
  const all = new Set([...(before ? [before] : []), ...seen]);
  if (all.size === 0) return null;
  return all.size === 1 ? [...all][0] : "mixed";
}

const ERROR_MAX = 500;
const TRUNCATED = "…";

/** 쪽마다의 실패 이유. retry = 여러 쪽 묶음이 실패했는데 이번 바퀴에 1쪽씩 다시 할 시간이 없었다. */
export type PageFailure = { page: number; reason: TranscribeFailure | "retry" };
type TranscribeFailure = Extract<TranscribeResult, { ok: false }>["reason"];

/**
 * convert_error 글: "pages 3:refused, 7:retry". 500자를 넘으면 자르고 끝에 …를 붙인다.
 * 이 글이 바퀴 사이의 기억이다: 여기 적힌 쪽은 다음 바퀴에 1쪽씩 한다 (singlePagesFrom).
 */
export function formatConvertError(failures: readonly PageFailure[]): string | null {
  if (failures.length === 0) return null;
  const text = `pages ${[...failures].sort((a, b) => a.page - b.page).map((f) => `${f.page}:${f.reason}`).join(", ")}`;
  if (text.length <= ERROR_MAX) return text;
  return text.slice(0, text.lastIndexOf(",", ERROR_MAX - TRUNCATED.length)) + TRUNCATED;
}

/**
 * 앞 바퀴의 convert_error에서 1쪽씩 할 쪽. "all"이면 남은 쪽 전부를 1쪽씩 한다:
 * 글이 잘렸거나(…) 이 모양이 아니면 어느 쪽이 실패했는지 다 알 수 없으므로, 같은 4쪽 묶음을 다시 만들지 않게 전부 1쪽씩.
 */
export function singlePagesFrom(error: string | null): Set<number> | "all" {
  if (error === null) return new Set();
  if (error.endsWith(TRUNCATED) || !/^pages \d+:[a-z]+(, \d+:[a-z]+)*$/.test(error)) return "all";
  return new Set([...error.matchAll(/(\d+):/g)].map((m) => Number(m[1])));
}

/** 남은 쪽을 묶음으로: 1쪽씩 할 쪽은 1쪽 묶음으로 앞에, 나머지는 이어진 순서대로 size쪽씩. */
function makeBatches(pending: number[], single: Set<number> | "all", size: number): number[][] {
  if (single === "all") return pending.map((p) => [p]);
  const singles = pending.filter((p) => single.has(p)).map((p) => [p]);
  const rest = pending.filter((p) => !single.has(p));
  const batches: number[][] = [];
  for (let i = 0; i < rest.length; i += size) batches.push(rest.slice(i, i + size));
  return [...singles, ...batches];
}

/**
 * 변환 한 바퀴 (약속 3절). 한 번 부르면 CONVERT_ROUND_MS 안에서 묶음 CONVERT_CONCURRENCY개를 동시에, body가 null인 쪽을 옮긴다.
 * - 묶음은 남은 쪽을 앞에서부터 batchPages쪽씩 (원본 쪽 번호 그대로). 원본 쪽 번호는 모델이 아니라 여기서 붙인다.
 * - 남은 시간이 묶음 하나의 시간 제한보다 적으면 새 묶음을 시작하지 않는다 (남은 쪽은 다음 호출이 한다).
 * - 실패한 여러 쪽 묶음은 1쪽씩 다시 한다. 이번 바퀴에 시간이 없으면 그 쪽들을 convert_error에 retry로 적고,
 *   다음 바퀴가 1쪽씩 한다. 그래서 같은 여러 쪽 묶음이 바퀴마다 다시 만들어지지 않는다 (끝없는 다시 부르기 없음).
 * - 1쪽으로도 실패한 쪽은 failedPages에 넣는다 (화면이 멈추고 쪽 번호를 보인다).
 * - 저장이 하나라도 실패하면 다른 일꾼도 새 묶음을 시작하지 않고, 모두 끝난 뒤 임대를 놓는다.
 * - 이미 다 옮긴 자료(md·html 포함)는 임대 없이 진행 수만 돌려준다.
 */
export async function convertMaterialCore(input: { examId: unknown; materialId: unknown }, deps: ConvertDeps): Promise<ConvertResult> {
  if (!input || !isPositiveInt(input.examId) || !isPositiveInt(input.materialId)) return { ok: false, reason: "not_found" };
  try {
    return await convertRound(input.examId, input.materialId, deps);
  } catch (e) {
    if (e instanceof MaterialLockedError) return { ok: false, reason: "locked" };
    throw e;
  }
}

async function convertRound(examId: number, materialId: number, deps: ConvertDeps): Promise<ConvertResult> {
  const { repo } = deps;
  const material = await repo.findMaterial(examId, materialId);
  if (!material) return { ok: false, reason: "not_found" };
  if (material.examStatus !== "draft") return { ok: false, reason: "locked" };

  const before = await repo.pageState(materialId);
  if (before.pending.length === 0) return { ok: true, total: before.total, done: before.total, failedPages: [], finished: true };
  if (!(await repo.acquireLease(materialId))) return { ok: false, reason: "busy" };

  const failures: PageFailure[] = [];
  const seenBy: string[] = [];
  let roundError: string | null = null;
  let thrown: unknown = null;
  try {
    const deadline = deps.now() + CONVERT_ROUND_MS;
    // 임대를 잡기 전에 읽은 남은 쪽은 다른 탭이 그사이 채웠을 수 있어 다시 읽는다.
    const { pending } = await repo.pageState(materialId);
    const bytes = pending.length > 0 ? await repo.download(material.path) : null;
    const pdf = bytes ? await deps.openPdf(bytes) : null;
    if (pending.length > 0 && !pdf) {
      roundError = bytes ? "pdf_unreadable" : "not_uploaded";
    } else if (pdf) {
      const title = material.fileName.replace(/\.pdf$/i, "");
      const queue = makeBatches(pending, singlePagesFrom(material.convertError), deps.batchPages);
      const enoughTime = () => deadline - deps.now() >= CONVERT_BATCH_TIMEOUT_MS;
      let stop = false;

      /** 묶음 하나. 시간이 모자라 시작하지 않았으면 null. */
      const runBatch = async (pages: number[]): Promise<TranscribeResult | null> => {
        let pdfBase64: string;
        try {
          pdfBase64 = await pdf.slice(pages);
        } catch {
          return { ok: false, reason: "error" };
        }
        // 자르는 동안에도 시간이 간다. Claude를 부르기 바로 앞에서 다시 본다.
        if (stop || !enoughTime()) return null;
        try {
          const r = await deps.transcribe({ pdfBase64, pageCount: pages.length, title }, CONVERT_BATCH_TIMEOUT_MS);
          // 쪽 순서가 1..n으로 하나씩 다 왔는지 (모양 검사는 transcribe가 하지만, 원본 쪽 번호를 붙이는 쪽에서 한 번 더 본다)
          if (r.ok && (r.pages.length !== pages.length || r.pages.some((p, i) => p.index !== i + 1))) return { ok: false, reason: "shape" };
          return r;
        } catch {
          return { ok: false, reason: "error" };
        }
      };

      const worker = async () => {
        try {
          while (!stop && queue.length > 0 && enoughTime()) {
            const pages = queue.shift()!;
            const r = await runBatch(pages);
            if (r === null) {
              queue.unshift(pages); // 시작하지 않은 묶음은 다음 바퀴가 같은 모양으로 한다
              return;
            }
            if (r.ok) {
              seenBy.push(r.convertedBy);
              await repo.savePages(materialId, r.pages.map((p, i) => ({ page: pages[i], body: p.body })));
            } else if (pages.length === 1) {
              failures.push({ page: pages[0], reason: r.reason });
            } else if (!stop && enoughTime()) {
              // 1쪽씩 다시: 맨 앞에 넣어 이 바퀴 안에서 먼저 한다
              queue.unshift(...pages.map((p) => [p]));
            } else {
              // 늦게 실패해 이번 바퀴에 1쪽씩 할 시간이 없다: 다음 바퀴가 1쪽씩 하도록 적어 둔다
              failures.push(...pages.map((page) => ({ page, reason: "retry" as const })));
            }
          }
        } catch (e) {
          stop = true; // 저장이 실패했다: 다른 일꾼도 새 묶음을 시작하지 않는다
          throw e;
        }
      };
      const settled = await Promise.allSettled(Array.from({ length: CONVERT_CONCURRENCY }, worker));
      const rejected = settled.find((r) => r.status === "rejected");
      if (rejected) throw rejected.reason;
      // 시작하지 못한 1쪽 묶음도 표시를 넘긴다. 이번 글로 덮으면 다음 바퀴가 그 쪽을 다시 여러 쪽 묶음에 넣는다.
      for (const b of queue) if (b.length === 1) failures.push({ page: b[0], reason: "retry" });
    }
  } catch (e) {
    thrown = e;
  } finally {
    // 임대는 모든 일꾼이 끝난 뒤(위의 allSettled)에 놓는다. 잠금 예외면 이 두 쓰기도 막히므로 삼킨다 (준비 완료 뒤에는 변환하지 않는다).
    const error = thrown ? "error" : (roundError ?? formatConvertError(failures));
    try {
      await repo.finishRound(materialId, { error, convertedBy: mergeConvertedBy(material.convertedBy, seenBy) });
      await repo.releaseLease(materialId);
    } catch (e) {
      if (!(e instanceof MaterialLockedError)) throw e;
    }
  }
  if (thrown) throw thrown;
  if (roundError) return { ok: false, reason: "error" };

  const after = await repo.pageState(materialId);
  return {
    ok: true,
    total: after.total,
    done: after.total - after.pending.length,
    failedPages: failures.filter((f) => f.reason !== "retry").map((f) => f.page).sort((a, b) => a - b),
    finished: after.pending.length === 0,
  };
}
