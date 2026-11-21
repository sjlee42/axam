import { describe, expect, it } from "vitest";

import { HEADING_SPLIT_VERSION } from "./heading-split";
import {
  checkFile,
  deleteMaterialCore,
  isMaterialPathOf,
  MATERIAL_LIMITS,
  materialPath,
  parseFileName,
  prepareUploadCore,
  registerMaterialCore,
  type MaterialRow,
  type MaterialsRepo,
  type NewMaterial,
} from "./materials-core";
import { NOTEBOOK_MARKDOWN_VERSION } from "./notebook-markdown";

const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const enc = (s: string) => new TextEncoder().encode(s);
const PDF = enc("%PDF-1.7 ...");

function fakeRepo(init: { status?: "draft" | "checking" | null; materials?: MaterialRow[]; file?: Uint8Array | null; registered?: boolean } = {}) {
  const calls: string[] = [];
  const inserted: NewMaterial[] = [];
  const repo: MaterialsRepo = {
    async findExam() {
      return init.status === null ? null : { status: init.status ?? "draft" };
    },
    async listMaterials() {
      return init.materials ?? [];
    },
    async createUploadUrl(path) {
      calls.push(`upload-url ${path}`);
      return { token: "tok" };
    },
    async download() {
      return init.file === undefined ? PDF : init.file;
    },
    async isRegistered() {
      return init.registered ?? false;
    },
    async insertMaterial(row) {
      inserted.push(row);
      calls.push(`insert ${row.fileName} ${row.sourceType} ${row.bodies.length}`);
      return 42;
    },
    async deleteMaterial(examId, id) {
      const found = (init.materials ?? []).some((m) => m.id === id);
      if (found) calls.push(`delete ${examId} ${id}`);
      return found;
    },
  };
  return { repo, calls, inserted };
}

const row = (m: Partial<MaterialRow>): MaterialRow => ({ id: 1, fileName: "x.pdf", kind: "lecture", sourceType: "pdf", pages: 1, bytes: 1, ...m });

describe("paths and names", () => {
  it("자리는 시험 번호 + 난수 + 형식 확장자, 다른 시험·다른 형식·다른 모양은 아니다", () => {
    for (const t of ["pdf", "md", "html", "ipynb"] as const) {
      const p = materialPath(7, UUID, t);
      expect(isMaterialPathOf(7, p, t)).toBe(true);
      expect(isMaterialPathOf(8, p, t)).toBe(false);
      expect(isMaterialPathOf(7, `exams/7/../8/${UUID}.${t}`, t)).toBe(false);
      expect(isMaterialPathOf(7, `exams/7/x.${t}`, t)).toBe(false);
    }
    // 이름은 .md인데 자리는 .pdf (형식을 바꿔 끼우기)
    expect(isMaterialPathOf(7, materialPath(7, UUID, "pdf"), "md")).toBe(false);
    expect(isMaterialPathOf(7, `exams/7/${UUID}.htm`, "html")).toBe(false);
  });

  it("파일 이름은 경로를 지우고 .pdf·.md·.html로 끝나야, 형식은 확장자로", () => {
    expect(parseFileName("C:\\자료\\03-동기부여.PDF")).toEqual({ fileName: "03-동기부여.PDF", sourceType: "pdf" });
    expect(parseFileName("notes/1주차.md")).toEqual({ fileName: "1주차.md", sourceType: "md" });
    expect(parseFileName("강의.HTML")).toEqual({ fileName: "강의.HTML", sourceType: "html" });
    expect(parseFileName("practice/BS-05-700__resample.ipynb")).toEqual({ fileName: "BS-05-700__resample.ipynb", sourceType: "ipynb" });
    expect(parseFileName("slides.pptx")).toBeNull();
    expect(parseFileName("page.htm")).toBeNull();
    expect(parseFileName("")).toBeNull();
  });
});

describe("checkFile", () => {
  it("pdf는 %PDF-로 시작해야", () => {
    expect(checkFile("pdf", PDF)).toEqual({ ok: true, text: null });
    expect(checkFile("pdf", enc("# 제목"))).toEqual({ ok: false, reason: "bad_format" });
  });

  it("md·html은 UTF-8 글자 (BOM은 뗀다), NUL이 있거나 이름만 바꾼 pdf면 bad_format, UTF-8이 아니면 not_utf8", () => {
    expect(checkFile("md", new Uint8Array([0xef, 0xbb, 0xbf, ...enc("# 가")]))).toEqual({ ok: true, text: "# 가" });
    expect(checkFile("html", enc("<h1>가</h1>"))).toEqual({ ok: true, text: "<h1>가</h1>" });
    expect(checkFile("md", PDF)).toEqual({ ok: false, reason: "bad_format" });
    expect(checkFile("md", new Uint8Array([0x23, 0x00, 0x41]))).toEqual({ ok: false, reason: "bad_format" });
    // EUC-KR "가" (0xB0 0xA1)
    expect(checkFile("html", new Uint8Array([0xb0, 0xa1]))).toEqual({ ok: false, reason: "not_utf8" });
  });
});

describe("prepareUploadCore", () => {
  it("작성 중이면 형식 확장자로 자리와 서명을 준다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await prepareUploadCore({ examId: 7, fileName: "a.md", size: 1000 }, repo, () => UUID)).toEqual({ ok: true, path: materialPath(7, UUID, "md"), token: "tok" });
    expect(calls).toEqual([`upload-url exams/7/${UUID}.md`]);
  });

  it("작성 중이 아니면 locked, 받지 않는 형식은 invalid", async () => {
    expect(await prepareUploadCore({ examId: 7, fileName: "a.pdf", size: 1000 }, fakeRepo({ status: "checking" }).repo, () => UUID)).toEqual({ ok: false, reason: "locked" });
    expect(await prepareUploadCore({ examId: 7, fileName: "a.pptx", size: 1000 }, fakeRepo().repo, () => UUID)).toEqual({ ok: false, reason: "invalid" });
  });

  it("크기 한도: pdf 파일 하나 50MiB, md·html 파일 하나 1MiB와 시험 합계 3MiB (pdf 크기는 합계에 들지 않는다)", async () => {
    const prep = (fileName: string, size: number, materials: MaterialRow[] = []) => prepareUploadCore({ examId: 7, fileName, size }, fakeRepo({ materials }).repo, () => UUID);
    expect((await prep("a.pdf", MATERIAL_LIMITS.pdfBytes)).ok).toBe(true);
    expect(await prep("a.pdf", MATERIAL_LIMITS.pdfBytes + 1)).toEqual({ ok: false, reason: "too_large" });
    expect(await prep("a.md", MATERIAL_LIMITS.textBytes + 1)).toEqual({ ok: false, reason: "too_large" });
    const texts = [row({ sourceType: "md", bytes: MATERIAL_LIMITS.textBytes }), row({ sourceType: "html", bytes: MATERIAL_LIMITS.textBytes }), row({ sourceType: "md", bytes: MATERIAL_LIMITS.textBytes - 10 })];
    expect(await prep("b.html", 11, texts)).toEqual({ ok: false, reason: "too_large" });
    expect((await prep("b.html", 10, texts)).ok).toBe(true);
    expect((await prep("b.html", 10, [row({ sourceType: "pdf", bytes: 40 * 1024 * 1024 })])).ok).toBe(true);
    // ipynb도 md·html과 같은 글자 한도·합계를 쓴다
    expect(await prep("a.ipynb", MATERIAL_LIMITS.textBytes + 1)).toEqual({ ok: false, reason: "too_large" });
    expect(await prep("b.ipynb", 11, texts)).toEqual({ ok: false, reason: "too_large" });
    expect(await prep("c.md", 11, [...texts.slice(0, 2), row({ sourceType: "ipynb", bytes: MATERIAL_LIMITS.textBytes - 10 })])).toEqual({ ok: false, reason: "too_large" });
  });
});

describe("registerMaterialCore", () => {
  const input = { examId: 7, path: materialPath(7, UUID, "pdf"), fileName: "a.pdf", kind: "lecture" };

  it("PDF는 쪽 수만큼 글자 없는 줄을 넣는다 (변환이 채운다)", async () => {
    const { repo, inserted } = fakeRepo();
    expect(await registerMaterialCore(input, repo, async () => 3)).toEqual({ ok: true, materialId: 42, sourceType: "pdf", pages: 3 });
    expect(inserted).toEqual([{ examId: 7, kind: "lecture", sourceType: "pdf", fileName: "a.pdf", path: input.path, bodies: [null, null, null], convertedBy: null }]);
  });

  it("md·html은 절로 나눠 글자까지 넣는다", async () => {
    const md = { ...input, path: materialPath(7, UUID, "md"), fileName: "1주차.md" };
    const { repo, inserted } = fakeRepo({ file: enc("머리말\n# 가\n하나\n# 나\n둘") });
    expect(await registerMaterialCore(md, repo, async () => null)).toEqual({ ok: true, materialId: 42, sourceType: "md", pages: 3 });
    expect(inserted[0]).toMatchObject({ sourceType: "md", bodies: ["머리말", "# 가\n하나", "# 나\n둘"], convertedBy: HEADING_SPLIT_VERSION });
  });

  it("ipynb는 마크다운으로 바꾼 뒤 md처럼 절로 나눈다", async () => {
    const nb = { ...input, path: materialPath(7, UUID, "ipynb"), fileName: "실습.ipynb" };
    const cells = [
      { cell_type: "markdown", metadata: {}, source: ["# 실습\n", "설명"] },
      { cell_type: "code", metadata: {}, source: "# 주석\nx = 1", outputs: [{ output_type: "stream", name: "stdout", text: "1\n" }] },
      { cell_type: "markdown", metadata: {}, source: "# 정리" },
      { cell_type: "markdown", metadata: {}, source: "끝" },
    ];
    const { repo, inserted } = fakeRepo({ file: enc(JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells })) });
    expect(await registerMaterialCore(nb, repo, async () => null)).toEqual({ ok: true, materialId: 42, sourceType: "ipynb", pages: 2 });
    expect(inserted[0]).toMatchObject({
      sourceType: "ipynb",
      bodies: ["# 실습\n설명\n\n```python\n# 주석\nx = 1\n```\n\n```text\n1\n```", "# 정리\n\n끝"],
      convertedBy: `${NOTEBOOK_MARKDOWN_VERSION}+${HEADING_SPLIT_VERSION}`,
    });
  });

  it("ipynb가 노트북 JSON이 아니거나 nbformat 4가 아니거나 글자가 없으면 bad_format", async () => {
    const nb = { ...input, path: materialPath(7, UUID, "ipynb"), fileName: "a.ipynb" };
    const reg = (text: string) => registerMaterialCore(nb, fakeRepo({ file: enc(text) }).repo, async () => null);
    expect(await reg("# 그냥 md")).toEqual({ ok: false, reason: "bad_format" });
    expect(await reg(JSON.stringify({ nbformat: 3, worksheets: [] }))).toEqual({ ok: false, reason: "bad_format" });
    expect(await reg(JSON.stringify({ nbformat: 4, metadata: {} }))).toEqual({ ok: false, reason: "bad_format" });
    expect(await reg(JSON.stringify({ nbformat: 4, metadata: {}, cells: [] }))).toEqual({ ok: false, reason: "bad_format" });
  });

  it("다른 시험의 자리, 이름과 자리의 형식이 다름, 없는 종류는 invalid", async () => {
    expect(await registerMaterialCore({ ...input, path: materialPath(8, UUID, "pdf") }, fakeRepo().repo, async () => 1)).toEqual({ ok: false, reason: "invalid" });
    expect(await registerMaterialCore({ ...input, fileName: "a.md" }, fakeRepo().repo, async () => 1)).toEqual({ ok: false, reason: "invalid" });
    expect(await registerMaterialCore({ ...input, kind: "video" }, fakeRepo().repo, async () => 1)).toEqual({ ok: false, reason: "invalid" });
  });

  it("안 올라왔거나, 형식이 내용과 다르거나, 글자가 없거나, 이미 등록된 자리", async () => {
    const md = { ...input, path: materialPath(7, UUID, "md"), fileName: "a.md" };
    expect(await registerMaterialCore(input, fakeRepo({ file: null }).repo, async () => 1)).toEqual({ ok: false, reason: "not_uploaded" });
    expect(await registerMaterialCore(input, fakeRepo({ file: enc("hello") }).repo, async () => 1)).toEqual({ ok: false, reason: "bad_format" });
    expect(await registerMaterialCore(input, fakeRepo().repo, async () => null)).toEqual({ ok: false, reason: "bad_format" });
    expect(await registerMaterialCore(md, fakeRepo({ file: new Uint8Array([0xb0, 0xa1]) }).repo, async () => 1)).toEqual({ ok: false, reason: "not_utf8" });
    expect(await registerMaterialCore(md, fakeRepo({ file: enc("  \n") }).repo, async () => 1)).toEqual({ ok: false, reason: "bad_format" });
    expect(await registerMaterialCore(input, fakeRepo({ registered: true }).repo, async () => 1)).toEqual({ ok: false, reason: "duplicate" });
  });

  it("시험 합계 pdf 300쪽을 넘으면 넣지 않는다 (md·html 절은 세지 않는다)", async () => {
    const { repo, calls } = fakeRepo({ materials: [row({ pages: 290 }), row({ id: 2, sourceType: "md", pages: 500 })] });
    expect(await registerMaterialCore(input, repo, async () => 11)).toEqual({ ok: false, reason: "too_many_pages" });
    expect(calls).toEqual([]);
    expect((await registerMaterialCore(input, fakeRepo({ materials: [row({ pages: 290 })] }).repo, async () => 10)).ok).toBe(true);
  });

  it("실제 크기는 받은 바이트로 다시 본다", async () => {
    const md = { ...input, path: materialPath(7, UUID, "md"), fileName: "a.md" };
    const big = enc("# 가\n" + "가".repeat(MATERIAL_LIMITS.textBytes / 3));
    expect(await registerMaterialCore(md, fakeRepo({ file: big }).repo, async () => 1)).toEqual({ ok: false, reason: "too_large" });
  });
});

describe("deleteMaterialCore", () => {
  it("이 시험의 자료만, 작성 중에만", async () => {
    const materials = [row({ id: 5 })];
    const ok = fakeRepo({ materials });
    expect(await deleteMaterialCore({ examId: 7, materialId: 5 }, ok.repo)).toEqual({ ok: true });
    expect(ok.calls).toEqual(["delete 7 5"]);
    expect(await deleteMaterialCore({ examId: 7, materialId: 6 }, fakeRepo({ materials }).repo)).toEqual({ ok: false, reason: "not_found" });
    expect(await deleteMaterialCore({ examId: 7, materialId: 5 }, fakeRepo({ materials, status: "checking" }).repo)).toEqual({ ok: false, reason: "locked" });
  });
});
