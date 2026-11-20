import { describe, expect, it } from "vitest";

import {
  deleteMaterialCore,
  isMaterialPathOf,
  MATERIAL_LIMITS,
  materialPath,
  parseFileName,
  prepareUploadCore,
  registerMaterialCore,
  type MaterialRow,
  type MaterialsRepo,
} from "./materials-core";

const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const PDF = new TextEncoder().encode("%PDF-1.7 ...");

function fakeRepo(init: { status?: "draft" | "checking" | null; materials?: MaterialRow[]; file?: Uint8Array | null; registered?: boolean } = {}) {
  const calls: string[] = [];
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
      calls.push(`insert ${row.fileName} ${row.kind} ${row.pages}`);
      return 42;
    },
    async deleteMaterial(id) {
      calls.push(`delete ${id}`);
    },
  };
  return { repo, calls };
}

describe("paths and names", () => {
  it("자리는 시험 번호 + 난수, 다른 시험·다른 모양은 아니다", () => {
    const p = materialPath(7, UUID);
    expect(isMaterialPathOf(7, p)).toBe(true);
    expect(isMaterialPathOf(8, p)).toBe(false);
    expect(isMaterialPathOf(7, `exams/7/../8/${UUID}.pdf`)).toBe(false);
    expect(isMaterialPathOf(7, "exams/7/x.pdf")).toBe(false);
  });

  it("파일 이름은 경로를 지우고 .pdf로 끝나야", () => {
    expect(parseFileName("C:\\자료\\03-동기부여.PDF")).toBe("03-동기부여.PDF");
    expect(parseFileName("notes.docx")).toBeNull();
    expect(parseFileName("")).toBeNull();
  });
});

describe("prepareUploadCore", () => {
  it("작성 중이면 자리와 서명을 준다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await prepareUploadCore({ examId: 7, fileName: "a.pdf", size: 1000 }, repo, () => UUID)).toEqual({ ok: true, path: materialPath(7, UUID), token: "tok" });
    expect(calls).toEqual([`upload-url exams/7/${UUID}.pdf`]);
  });

  it("작성 중이 아니면 locked, 시험 합계 크기를 넘으면 too_large", async () => {
    expect(await prepareUploadCore({ examId: 7, fileName: "a.pdf", size: 1000 }, fakeRepo({ status: "checking" }).repo, () => UUID)).toEqual({ ok: false, reason: "locked" });
    const big = [{ id: 1, fileName: "x.pdf", kind: "lecture" as const, pages: 10, bytes: MATERIAL_LIMITS.totalBytes - 10 }];
    expect(await prepareUploadCore({ examId: 7, fileName: "a.pdf", size: 11 }, fakeRepo({ materials: big }).repo, () => UUID)).toEqual({ ok: false, reason: "too_large" });
  });
});

describe("registerMaterialCore", () => {
  const input = { examId: 7, path: materialPath(7, UUID), fileName: "a.pdf", kind: "lecture" };

  it("PDF를 읽어 쪽 수와 함께 넣는다", async () => {
    const { repo, calls } = fakeRepo();
    expect(await registerMaterialCore(input, repo, async () => 62)).toEqual({ ok: true, materialId: 42, pages: 62 });
    expect(calls).toEqual(["insert a.pdf lecture 62"]);
  });

  it("다른 시험의 자리, 없는 종류는 invalid", async () => {
    expect(await registerMaterialCore({ ...input, path: materialPath(8, UUID) }, fakeRepo().repo, async () => 1)).toEqual({ ok: false, reason: "invalid" });
    expect(await registerMaterialCore({ ...input, kind: "video" }, fakeRepo().repo, async () => 1)).toEqual({ ok: false, reason: "invalid" });
  });

  it("안 올라왔거나, PDF가 아니거나, 이미 등록된 자리", async () => {
    expect(await registerMaterialCore(input, fakeRepo({ file: null }).repo, async () => 1)).toEqual({ ok: false, reason: "not_uploaded" });
    expect(await registerMaterialCore(input, fakeRepo({ file: new TextEncoder().encode("hello") }).repo, async () => 1)).toEqual({ ok: false, reason: "not_pdf" });
    expect(await registerMaterialCore(input, fakeRepo().repo, async () => null)).toEqual({ ok: false, reason: "not_pdf" });
    expect(await registerMaterialCore(input, fakeRepo({ registered: true }).repo, async () => 1)).toEqual({ ok: false, reason: "duplicate" });
  });

  it("시험 합계 100쪽을 넘으면 넣지 않는다", async () => {
    const { repo, calls } = fakeRepo({ materials: [{ id: 1, fileName: "x.pdf", kind: "lecture", pages: 62, bytes: 100 }] });
    expect(await registerMaterialCore(input, repo, async () => 39)).toEqual({ ok: false, reason: "too_many_pages" });
    expect(calls).toEqual([]);
  });
});

describe("deleteMaterialCore", () => {
  it("이 시험의 자료만, 작성 중에만", async () => {
    const materials = [{ id: 5, fileName: "x.pdf", kind: "lecture" as const, pages: 1, bytes: 1 }];
    const ok = fakeRepo({ materials });
    expect(await deleteMaterialCore({ examId: 7, materialId: 5 }, ok.repo)).toEqual({ ok: true });
    expect(ok.calls).toEqual(["delete 5"]);
    expect(await deleteMaterialCore({ examId: 7, materialId: 6 }, fakeRepo({ materials }).repo)).toEqual({ ok: false, reason: "not_found" });
    expect(await deleteMaterialCore({ examId: 7, materialId: 5 }, fakeRepo({ materials, status: "checking" }).repo)).toEqual({ ok: false, reason: "locked" });
  });
});
