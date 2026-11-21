// 강의자료 pdf → 쪽 글자 변환 (약속_강의자료글자 3절). next/*·server-only에 기대지 않는다.
// 올리기·등록은 materials-core.ts. 변환은 작성 중에만 한다 (준비 완료 뒤에는 DB가 잠근다).
// exam-ai에서는 타입만 가져온다 (Claude 호출은 deps.transcribe로 받는다).
import type { ExamStatus } from "../db-enums";
import type { TranscribeInput, TranscribeResult } from "../exam-ai/transcribe";
import { isPositiveInt } from "../ids";
import { CONVERT_BATCH_TIMEOUT_MS, CONVERT_CONCURRENCY, CONVERT_ROUND_MS } from "../rules";
import type { SourceType } from "./materials-core";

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

  // 예외가 나도 그때까지 모은 것으로 바퀴를 끝맺는다 (finally).
  const progress: RoundProgress = { failures: [], seenBy: [] };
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
      const round: Round = { materialId, pdf, title: material.fileName.replace(/\.pdf$/i, ""), deadline, deps };
      await transcribePending(round, makeBatches(pending, singlePagesFrom(material.convertError), deps.batchPages), progress);
    }
  } catch (e) {
    thrown = e;
  } finally {
    // 임대는 모든 일꾼이 끝난 뒤(transcribePending의 allSettled)에 놓는다. 잠금 예외면 이 두 쓰기도 막히므로 삼킨다 (준비 완료 뒤에는 변환하지 않는다).
    const error = thrown ? "error" : (roundError ?? formatConvertError(progress.failures));
    try {
      await repo.finishRound(materialId, { error, convertedBy: mergeConvertedBy(material.convertedBy, progress.seenBy) });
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
    failedPages: progress.failures.filter((f) => f.reason !== "retry").map((f) => f.page).sort((a, b) => a - b),
    finished: after.pending.length === 0,
  };
}

/** 한 바퀴가 모으는 것: 실패한 쪽과 실제로 답한 모델 / 지시문 버전. 일꾼들이 덧붙인다. */
type RoundProgress = { failures: PageFailure[]; seenBy: string[] };

type Round = {
  materialId: number;
  pdf: { slice(pages: number[]): Promise<string> };
  title: string;
  deadline: number;
  deps: ConvertDeps;
};

/** 남은 시간이 묶음 하나의 시간 제한 이상인지 (모자라면 새 묶음을 시작하지 않는다). */
const enoughTime = (round: Round) => round.deadline - round.deps.now() >= CONVERT_BATCH_TIMEOUT_MS;

/** 묶음 queue를 일꾼 CONVERT_CONCURRENCY개가 나눠 옮긴다. 저장이 실패하면 모든 일꾼이 끝난 뒤 그 예외를 던진다. */
async function transcribePending(round: Round, queue: number[][], progress: RoundProgress): Promise<void> {
  const state = { stop: false };
  const settled = await Promise.allSettled(Array.from({ length: CONVERT_CONCURRENCY }, () => worker(round, queue, progress, state)));
  const rejected = settled.find((r) => r.status === "rejected");
  if (rejected) throw rejected.reason;
  // 시작하지 못한 1쪽 묶음도 표시를 넘긴다. 이번 글로 덮으면 다음 바퀴가 그 쪽을 다시 여러 쪽 묶음에 넣는다.
  for (const b of queue) if (b.length === 1) progress.failures.push({ page: b[0], reason: "retry" });
}

async function worker(round: Round, queue: number[][], progress: RoundProgress, state: { stop: boolean }): Promise<void> {
  try {
    while (!state.stop && queue.length > 0 && enoughTime(round)) {
      const pages = queue.shift()!;
      const r = await runBatch(round, pages, () => !state.stop && enoughTime(round));
      if (r === null) {
        queue.unshift(pages); // 시작하지 않은 묶음은 다음 바퀴가 같은 모양으로 한다
        return;
      }
      if (r.ok) {
        progress.seenBy.push(r.convertedBy);
        await round.deps.repo.savePages(round.materialId, r.pages.map((p, i) => ({ page: pages[i], body: p.body })));
      } else if (pages.length === 1) {
        progress.failures.push({ page: pages[0], reason: r.reason });
      } else if (!state.stop && enoughTime(round)) {
        // 1쪽씩 다시: 맨 앞에 넣어 이 바퀴 안에서 먼저 한다
        queue.unshift(...pages.map((p) => [p]));
      } else {
        // 늦게 실패해 이번 바퀴에 1쪽씩 할 시간이 없다: 다음 바퀴가 1쪽씩 하도록 적어 둔다
        progress.failures.push(...pages.map((page) => ({ page, reason: "retry" as const })));
      }
    }
  } catch (e) {
    state.stop = true; // 저장이 실패했다: 다른 일꾼도 새 묶음을 시작하지 않는다
    throw e;
  }
}

/** 묶음 하나. 시간이 모자라(canStart가 false) 시작하지 않았으면 null. */
async function runBatch(round: Round, pages: number[], canStart: () => boolean): Promise<TranscribeResult | null> {
  let pdfBase64: string;
  try {
    pdfBase64 = await round.pdf.slice(pages);
  } catch {
    return { ok: false, reason: "error" };
  }
  // 자르는 동안에도 시간이 간다. Claude를 부르기 바로 앞에서 다시 본다.
  if (!canStart()) return null;
  try {
    const r = await round.deps.transcribe({ pdfBase64, pageCount: pages.length, title: round.title }, CONVERT_BATCH_TIMEOUT_MS);
    // 쪽 순서가 1..n으로 하나씩 다 왔는지 (모양 검사는 transcribe가 하지만, 원본 쪽 번호를 붙이는 쪽에서 한 번 더 본다)
    if (r.ok && (r.pages.length !== pages.length || r.pages.some((p, i) => p.index !== i + 1))) return { ok: false, reason: "shape" };
    return r;
  } catch {
    return { ok: false, reason: "error" };
  }
}
