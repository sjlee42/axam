import { describe, expect, it } from "vitest";

import { CONVERT_BATCH_TIMEOUT_MS, CONVERT_CONCURRENCY, CONVERT_ROUND_MS } from "../rules";
import type { TranscribeResult } from "../exam-ai/transcribe";
import { convertMaterialCore, formatConvertError, MaterialLockedError, mergeConvertedBy, singlePagesFrom, type ConvertDeps } from "./material-convert-core";

const PDF = new TextEncoder().encode("%PDF-1.7 ...");

describe("mergeConvertedBy", () => {
  it("같은 값이면 그 값, 다르면 mixed", () => {
    expect(mergeConvertedBy(null, [])).toBeNull();
    expect(mergeConvertedBy(null, ["a", "a"])).toBe("a");
    expect(mergeConvertedBy("a", ["a"])).toBe("a");
    expect(mergeConvertedBy("a", ["b"])).toBe("mixed");
    expect(mergeConvertedBy(null, ["a", "b"])).toBe("mixed");
    expect(mergeConvertedBy("mixed", [])).toBe("mixed");
  });
});

describe("convertMaterialCore", () => {
  type State = {
    body: (string | null)[];
    status?: "draft" | "ready";
    lease?: boolean;
    convertedBy?: string | null;
    convertError?: string | null;
    file?: Uint8Array | null;
    /** 이 번째 savePages에서 던진다 (1부터). */
    saveThrowsAt?: { call: number; error: Error };
  };

  /** 가짜 시계: 묶음 하나가 cost ms 걸린다. transcribe가 pages(묶음 안 순서 → 결과)를 정한다. */
  function harness(state: State, transcribe: (pages: number[]) => TranscribeResult | "throw", cost: number | ((pages: number[]) => number) = 1_000) {
    const log: string[] = [];
    const starts: number[] = [];
    let clock = 0;
    let saves = 0;
    const finished: { error: string | null; convertedBy: string | null }[] = [];
    let leaseHeld = false;
    const deps: ConvertDeps = {
      batchPages: 4,
      now: () => clock,
      repo: {
        async findMaterial(examId, materialId) {
          if (examId !== 7 || materialId !== 3) return null;
          return { examStatus: state.status ?? "draft", sourceType: "pdf", fileName: "강의.pdf", path: "p", convertedBy: state.convertedBy ?? null, convertError: state.convertError ?? null };
        },
        async acquireLease() {
          if (state.lease) return false;
          leaseHeld = true;
          log.push("lease");
          return true;
        },
        async releaseLease() {
          leaseHeld = false;
          log.push("release");
        },
        async pageState() {
          return { total: state.body.length, pending: state.body.flatMap((b, i) => (b === null ? [i + 1] : [])) };
        },
        async download() {
          return state.file === undefined ? PDF : state.file;
        },
        async savePages(_id, pages) {
          saves++;
          if (state.saveThrowsAt?.call === saves) throw state.saveThrowsAt.error;
          for (const p of pages) if (state.body[p.page - 1] === null) state.body[p.page - 1] = p.body;
        },
        async finishRound(_id, r) {
          if (state.status === "ready") throw new MaterialLockedError("exam content is locked");
          finished.push(r);
          state.convertError = r.error;
          state.convertedBy = r.convertedBy;
        },
      },
      async openPdf(bytes) {
        if (bytes === null || bytes.length === 0) return null;
        return { slice: async (pages) => pages.join(",") };
      },
      async transcribe(input, timeoutMs) {
        expect(timeoutMs).toBe(CONVERT_BATCH_TIMEOUT_MS);
        expect(input.title).toBe("강의");
        const pages = input.pdfBase64.split(",").map(Number);
        expect(input.pageCount).toBe(pages.length);
        log.push(`batch ${input.pdfBase64}`);
        starts.push(clock);
        clock += typeof cost === "number" ? cost : cost(pages);
        const r = transcribe(pages);
        if (r === "throw") throw new Error("network");
        return r;
      },
    };
    return { deps, log, finished, starts, leaseHeld: () => leaseHeld, batches: () => log.filter((l) => l.startsWith("batch")) };
  }

  const okAll = (pages: number[]): TranscribeResult => ({ ok: true, pages: pages.map((p, i) => ({ index: i + 1, body: `쪽${p}` })), convertedBy: "m / v1" });
  const nulls = (n: number) => Array.from({ length: n }, () => null);

  it("남은 쪽을 4쪽씩 옮기고 원본 쪽 번호로 쓴다", async () => {
    const state: State = { body: ["이미", null, null, null, null, null, null] };
    const h = harness(state, okAll);
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps)).toEqual({ ok: true, total: 7, done: 7, failedPages: [], finished: true });
    expect(state.body).toEqual(["이미", "쪽2", "쪽3", "쪽4", "쪽5", "쪽6", "쪽7"]);
    expect(h.log.filter((l) => l.startsWith("batch")).sort()).toEqual(["batch 2,3,4,5", "batch 6,7"]);
    expect(h.finished).toEqual([{ error: null, convertedBy: "m / v1" }]);
    expect(h.leaseHeld()).toBe(false);
  });

  it("다 옮긴 자료는 임대 없이 진행 수만", async () => {
    const h = harness({ body: ["a", ""] }, okAll);
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps)).toEqual({ ok: true, total: 2, done: 2, failedPages: [], finished: true });
    expect(h.log).toEqual([]);
  });

  it("다른 시험·없는 자료는 not_found, 작성 중이 아니면 locked, 다른 탭이 임대 중이면 busy", async () => {
    expect(await convertMaterialCore({ examId: 8, materialId: 3 }, harness({ body: [null] }, okAll).deps)).toEqual({ ok: false, reason: "not_found" });
    expect(await convertMaterialCore({ examId: 7, materialId: "3" }, harness({ body: [null] }, okAll).deps)).toEqual({ ok: false, reason: "not_found" });
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, harness({ body: [null], status: "ready" }, okAll).deps)).toEqual({ ok: false, reason: "locked" });
    const busy = harness({ body: [null], lease: true }, okAll);
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, busy.deps)).toEqual({ ok: false, reason: "busy" });
    expect(busy.log).toEqual([]);
  });

  it("실패한 묶음은 1쪽씩 다시 하고, 1쪽으로도 안 되는 쪽만 failedPages와 convert_error에", async () => {
    const state: State = { body: nulls(4) };
    const h = harness(state, (pages) => (pages.length > 1 || pages[0] === 3 ? { ok: false, reason: pages[0] === 3 ? "refused" : "truncated" } : okAll(pages)));
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps)).toEqual({ ok: true, total: 4, done: 3, failedPages: [3], finished: false });
    expect(state.body).toEqual(["쪽1", "쪽2", null, "쪽4"]);
    expect(h.finished).toEqual([{ error: "pages 3:refused", convertedBy: "m / v1" }]);
  });

  it("쪽 수가 안 맞거나 순서가 다른 결과, 던진 오류도 실패로 다룬다", async () => {
    const short = harness({ body: nulls(2) }, (pages) => (pages.length === 2 ? { ok: true, pages: [{ index: 1, body: "x" }], convertedBy: "m" } : "throw"));
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, short.deps)).toMatchObject({ ok: true, done: 0, failedPages: [1, 2] });
    expect(short.finished[0].error).toBe("pages 1:error, 2:error");
    const swapped = harness({ body: nulls(2) }, (pages) => ({ ok: true, pages: pages.map((_, i) => ({ index: pages.length - i, body: "x" })), convertedBy: "m" }));
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, swapped.deps)).toMatchObject({ ok: true, done: 2 });
    expect(swapped.log.filter((l) => l.startsWith("batch"))).toEqual(["batch 1,2", "batch 1", "batch 2"]);
  });

  it("남은 시간이 묶음 하나의 제한보다 적으면 새 묶음을 시작하지 않는다 (다음 호출이 이어 한다)", async () => {
    const state: State = { body: nulls(4 * 40) };
    const h = harness(state, okAll, CONVERT_BATCH_TIMEOUT_MS / CONVERT_CONCURRENCY);
    const r = await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps);
    expect(r).toMatchObject({ ok: true, failedPages: [], finished: false });
    expect(h.starts.length).toBeGreaterThan(0);
    expect(Math.max(...h.starts)).toBeLessThanOrEqual(CONVERT_ROUND_MS - CONVERT_BATCH_TIMEOUT_MS);
    expect(r.ok && r.done).toBe(h.starts.length * 4);
  });

  it("묶음마다 모델이 다르면 mixed, 앞서 적힌 값과 다르면 mixed", async () => {
    let n = 0;
    const h = harness({ body: nulls(5) }, (pages) => ({ ...(okAll(pages) as { ok: true; pages: { index: number; body: string }[] }), convertedBy: n++ === 0 ? "a" : "b" }));
    await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps);
    expect(h.finished[0].convertedBy).toBe("mixed");
    const h2 = harness({ body: [null], convertedBy: "old" }, okAll);
    await convertMaterialCore({ examId: 7, materialId: 3 }, h2.deps);
    expect(h2.finished[0].convertedBy).toBe("mixed");
  });

  it("파일이 없거나 열리지 않으면 error, 임대는 놓는다", async () => {
    const missing = harness({ body: [null], file: null }, okAll);
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, missing.deps)).toEqual({ ok: false, reason: "error" });
    expect(missing.finished).toEqual([{ error: "not_uploaded", convertedBy: null }]);
    expect(missing.leaseHeld()).toBe(false);
    const broken = harness({ body: [null], file: new Uint8Array() }, okAll);
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, broken.deps)).toEqual({ ok: false, reason: "error" });
    expect(broken.finished[0].error).toBe("pdf_unreadable");
  });
  /** 화면처럼 이어 부른다: ok이고 덜 됐고 failedPages가 없으면 다시. 끝없이 돌면 limit에서 멈추고 그 수를 돌려준다. */
  async function callLikeScreen(deps: ConvertDeps, limit = 20) {
    let calls = 0;
    let last;
    do {
      last = await convertMaterialCore({ examId: 7, materialId: 3 }, deps);
      calls++;
    } while (last.ok && !last.finished && last.failedPages.length === 0 && calls < limit);
    return { calls, last };
  }

  it("여러 쪽 묶음이 늦게 실패해도(시간 초과) 다음 바퀴가 그 쪽들을 1쪽씩 해서 끝난다 (같은 묶음을 바퀴마다 다시 만들지 않는다)", async () => {
    const state: State = { body: nulls(8) };
    // 여러 쪽 묶음은 늘 시간 제한을 넘겨 실패하고, 1쪽 묶음은 된다
    const late = CONVERT_ROUND_MS - CONVERT_BATCH_TIMEOUT_MS + 1;
    const h = harness(state, (pages) => (pages.length > 1 ? { ok: false, reason: "error" } : okAll(pages)), (pages) => (pages.length > 1 ? late : 1_000));
    const { calls, last } = await callLikeScreen(h.deps);
    expect(last).toMatchObject({ ok: true, finished: true, failedPages: [] });
    expect(calls).toBeLessThan(6);
    // 4쪽 묶음은 쪽마다 많아야 한 번 (실패한 묶음을 다시 4쪽으로 만들지 않는다)
    const multi = h.batches().filter((b) => b.includes(","));
    expect(new Set(multi).size).toBe(multi.length);
    expect(state.body.every((b) => b !== null)).toBe(true);
  });

  it("늦게 실패한 쪽이 1쪽으로도 안 되면 failedPages로 나가 화면이 멈춘다", async () => {
    const late = CONVERT_ROUND_MS - CONVERT_BATCH_TIMEOUT_MS + 1;
    const h = harness({ body: nulls(4) }, () => ({ ok: false, reason: "error" }), (pages) => (pages.length > 1 ? late : 1_000));
    const first = await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps);
    expect(first).toMatchObject({ ok: true, failedPages: [], finished: false });
    expect(h.finished[0].error).toBe("pages 1:retry, 2:retry, 3:retry, 4:retry");
    const { calls, last } = await callLikeScreen(h.deps);
    expect(calls).toBe(1);
    expect(last).toMatchObject({ ok: true, failedPages: [1, 2, 3, 4], finished: false });
    expect(h.finished.at(-1)!.error).toBe("pages 1:error, 2:error, 3:error, 4:error");
  });

  it("시간이 없어 시작하지 못한 1쪽 묶음도 표시를 넘긴다", async () => {
    // 앞 바퀴가 1~12쪽을 1쪽씩 하라고 남겼고, 1쪽 묶음 하나가 바퀴 하나를 거의 다 쓴다
    const state: State = { body: nulls(12), convertError: formatConvertError(Array.from({ length: 12 }, (_, i) => ({ page: i + 1, reason: "retry" as const }))) };
    const h = harness(state, okAll, CONVERT_ROUND_MS - CONVERT_BATCH_TIMEOUT_MS + 1);
    await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps);
    expect(h.batches().every((b) => !b.includes(","))).toBe(true);
    const marked = singlePagesFrom(state.convertError!);
    const left = state.body.flatMap((b, i) => (b === null ? [i + 1] : []));
    expect(left.length).toBeGreaterThan(0);
    expect(marked === "all" || left.every((p) => marked.has(p))).toBe(true);
  });

  it("저장이 실패하면 다른 일꾼도 새 묶음을 시작하지 않고, 모두 끝난 뒤 임대를 놓는다", async () => {
    const state: State = { body: nulls(40), saveThrowsAt: { call: 1, error: new Error("db down") } };
    const h = harness(state, okAll);
    await expect(convertMaterialCore({ examId: 7, materialId: 3 }, h.deps)).rejects.toThrow("db down");
    expect(h.batches().length).toBeLessThanOrEqual(CONVERT_CONCURRENCY);
    expect(h.leaseHeld()).toBe(false);
    expect(h.log.at(-1)).toBe("release");
    expect(h.finished.at(-1)!.error).toBe("error");
  });

  it("변환 중 잠금 예외가 나면 locked (끝 기록·임대 놓기가 막혀도)", async () => {
    const state: State = { body: nulls(4), saveThrowsAt: { call: 1, error: new MaterialLockedError("exam content is locked") } };
    const h = harness(state, (pages) => {
      state.status = "ready"; // 그사이 [최종 완료]
      return okAll(pages);
    });
    expect(await convertMaterialCore({ examId: 7, materialId: 3 }, h.deps)).toEqual({ ok: false, reason: "locked" });
  });

  it("convert_error 글: 쪽 순, 500자를 넘으면 자르고 …, 잘렸거나 모르는 모양이면 전부 1쪽씩", () => {
    expect(formatConvertError([])).toBeNull();
    expect(formatConvertError([{ page: 7, reason: "retry" }, { page: 3, reason: "refused" }])).toBe("pages 3:refused, 7:retry");
    expect(singlePagesFrom("pages 3:refused, 7:retry")).toEqual(new Set([3, 7]));
    expect(singlePagesFrom(null)).toEqual(new Set());
    const long = formatConvertError(Array.from({ length: 300 }, (_, i) => ({ page: i + 1, reason: "truncated" as const })))!;
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long.endsWith("…")).toBe(true);
    expect(singlePagesFrom(long)).toBe("all");
    expect(singlePagesFrom("error")).toBe("all");
    expect(singlePagesFrom("pdf_unreadable")).toBe("all");
  });
});
