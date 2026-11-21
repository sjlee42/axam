import { EXAM_NOT_FOUND, failTexts, NOT_LOGGED_IN } from "./common";

export const materialsText = {
  // 강의자료 (약속_강의자료글자: pdf는 올린 뒤 AI가 쪽마다 글자로 옮기고, md·html·ipynb는 등록할 때 절로 나눈다)
  materialsTitle: "강의자료",
  materialsNote:
    "시험 AI는 이 시험의 강의자료와 제시문 안에서만 답합니다. PDF·MD·HTML·ipynb를 올릴 수 있습니다. PDF는 올린 뒤 AI가 쪽마다 글자로 옮기고, 시험 AI는 옮긴 글자만 읽습니다. [글자 보기]로 확인해 주세요.",
  materialsLimits: "PDF는 파일 하나 50MB, 시험 합계 300쪽까지. MD·HTML·ipynb는 파일 하나 1MB, 시험 합계 3MB까지.",
  materialsImageNote: "MD·HTML·ipynb 안의 그림은 AI가 읽지 못합니다 (ipynb의 그림 출력은 빠집니다). 그림 속 내용이 필요하면 글로 적어 넣거나 PDF로 올려 주세요.",
  materialsNotebookNote: "교수용 정답 노트북은 시험 AI가 답으로 쓸 수 있습니다. 학생용만 올려 주세요.",
  noMaterials: "아직 올린 강의자료가 없습니다.",
  unitCount: { page: (n: number) => `${n}쪽`, section: (n: number) => `${n}절` },
  chooseFile: "파일 (PDF·MD·HTML·ipynb, 여러 개 가능)",
  dropHint: "PDF·MD·HTML·ipynb 파일을 여기로 끌어다 놓으면 바로 올라갑니다. 아래에서 골라 [올리기]를 눌러도 됩니다. 여러 파일을 한 번에 올릴 수 있습니다.",
  dropActive: "놓으면 바로 올립니다.",
  droppedSkipped: "PDF·MD·HTML·ipynb가 아닌 파일은 빼고 올렸습니다.",
  upload: "올리기",
  uploading: "올리는 중…",
  uploadStages: { sending: "파일 보내는 중… (1/2)", checking: "등록하는 중… (2/2)" },
  uploadFileStep: (index: number, count: number) => `${index}/${count}번째 파일 · `,
  uploadedFiles: (files: string[]) => `올렸습니다: ${files.join(", ")}`,
  uploadFailedFile: (name: string, reason: string) => `${name}: ${reason}`,
  // PDF 글자 옮기기 (convert 경로)
  convertDone: "글자로 옮김",
  converting: (done: number, total: number) => `글자로 옮기는 중 ${done}/${total}쪽`,
  convertWaiting: (done: number, total: number) => `옮기기 전 ${done}/${total}쪽`,
  convertFailedPages: (pages: number[]) => `${pages.join(", ")}쪽을 옮기지 못했습니다.`,
  convertFailed: (reason: string) => `글자로 옮기지 못했습니다: ${reason}`,
  convertStalled: "변환이 진행되지 않습니다.",
  convertResume: "이어서 변환",
  convertFailHint: "계속 안 되면 이 파일을 빼고, 고쳐서 다시 올려 주세요.",
  convertErrors: {
    unauthorized: NOT_LOGGED_IN,
    not_found: "이 강의자료를 찾을 수 없습니다.",
    locked: "작성 중일 때만 글자로 옮길 수 있습니다.",
    error: "글자로 옮기지 못했습니다. 잠시 뒤 [이어서 변환]을 눌러 주세요.",
  } as Record<string, string>,
  viewText: "글자 보기",
  // [글자 보기] (읽기 전용)
  materialTextTitle: "강의자료 글자 보기",
  materialTextNote:
    "시험 AI가 읽는 글자입니다. 여기서 고칠 수 없습니다. 표·그림·수식이 빠졌거나 틀렸으면 강의자료 칸에서 파일을 빼고, 고쳐서 다시 올려 주세요.",
  materialTextSummary: (flagged: number, total: string) => (flagged === 0 ? `모두 ${total}` : `모두 ${total} · 살펴볼 곳 ${flagged}`),
  materialTextFlags: {
    pending: "아직 옮기지 않음",
    empty: "빈 쪽",
    sparse: "글자가 거의 없음 (그림·표만 있는 쪽일 수 있음)",
  },
  deleteMaterial: "지우기",
  deleteMaterialLabel: (f: string) => `${f} 지우기`,
  materialErrors: {
    invalid: "PDF·MD·HTML·ipynb 파일을 골라 주세요.",
    not_found: EXAM_NOT_FOUND,
    locked: "작성 중일 때만 강의자료를 올리거나 뺄 수 있습니다.",
    too_large: "파일이 너무 큽니다 (PDF 하나 50MB, MD·HTML·ipynb 하나 1MB, 시험 합계 MD·HTML·ipynb 3MB까지).",
    not_uploaded: "파일이 올라가지 않았습니다. 다시 해 주세요.",
    bad_format: "파일 이름의 형식과 내용이 맞지 않습니다 (PDF·MD·HTML·ipynb만 받습니다. ipynb는 Jupyter nbformat 4 노트북이어야 합니다).",
    not_utf8: "MD·HTML·ipynb 파일은 UTF-8로 저장해서 올려 주세요.",
    too_many_pages: "이 시험의 PDF가 합쳐 300쪽을 넘습니다.",
    duplicate: "이미 올린 파일입니다.",
    upload_failed: "파일을 올리지 못했습니다. 다시 해 주세요.",
    ...failTexts("처리하지"),
  } as Record<string, string>,
};
