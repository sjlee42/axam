import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { countPdfPages, openPdf } from "./pdf-pages";

/** 쪽마다 너비가 다른 PDF (잘라 낸 쪽이 원본의 어느 쪽인지 너비로 알아본다). */
async function makePdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) doc.addPage([100 + i, 200]);
  return doc.save();
}

describe("pdf-pages", () => {
  it("쪽 수를 세고, 열지 못하면 null", async () => {
    expect(await countPdfPages(await makePdf(7))).toBe(7);
    expect(await countPdfPages(new TextEncoder().encode("%PDF-1.7 broken"))).toBeNull();
    expect(await openPdf(new TextEncoder().encode("not a pdf"))).toBeNull();
  });

  it("원본 쪽 번호대로 잘라 낸다", async () => {
    const pdf = (await openPdf(await makePdf(9)))!;
    const cut = await PDFDocument.load(Buffer.from(await pdf.slice([5, 6, 9]), "base64"));
    expect(cut.getPages().map((p) => p.getWidth())).toEqual([105, 106, 109]);
  });

  it("범위 밖 쪽은 잘라 내지 않는다", async () => {
    const pdf = (await openPdf(await makePdf(3)))!;
    await expect(pdf.slice([0])).rejects.toThrow();
    await expect(pdf.slice([4])).rejects.toThrow();
    await expect(pdf.slice([])).rejects.toThrow();
  });
});
