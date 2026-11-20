// PDF 쪽 세기와 잘라 내기 (pdf-lib). 올리기 검사(쪽 수)와 변환(4쪽 묶음을 Claude에 보내기)이 쓴다.
// 글자는 여기서 뽑지 않는다. 옮기기는 Claude가 한다 (약속_강의자료글자 0절).
import { PDFDocument } from "pdf-lib";

const LOAD = { ignoreEncryption: true, updateMetadata: false } as const;

/** 쪽 수. 열지 못하면 null. */
export async function countPdfPages(pdf: Uint8Array): Promise<number | null> {
  try {
    return (await PDFDocument.load(pdf, LOAD)).getPageCount();
  } catch {
    return null;
  }
}

/** 한 번 열어 두고 원본 쪽 번호(1부터)들만 담은 새 PDF를 base64로 잘라 낸다. 열지 못하면 null. */
export async function openPdf(pdf: Uint8Array): Promise<{ slice(pages: number[]): Promise<string> } | null> {
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(pdf, LOAD);
  } catch {
    return null;
  }
  const count = source.getPageCount();
  return {
    async slice(pages) {
      if (pages.length === 0 || pages.some((p) => !Number.isInteger(p) || p < 1 || p > count)) throw new Error(`pdf slice: pages out of range (1..${count})`);
      const out = await PDFDocument.create();
      for (const page of await out.copyPages(source, pages.map((p) => p - 1))) out.addPage(page);
      return Buffer.from(await out.save()).toString("base64");
    },
  };
}
