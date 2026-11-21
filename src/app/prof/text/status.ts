import { BAD_REQUEST, EXAM_NOT_FOUND, failTexts } from "./common";

export const statusText = {
  // 상태 버튼
  statusTitle: "시험 상태",
  // 단계 표시의 5단계는 채점 중·채점 완료를 함께 나타낸다
  stepGrading: "채점",
  stepDone: "(완료)",
  actions: {
    select_done: { label: "선택 완료", note: "점검 중으로 넘어갑니다. 점검 중에는 묶음만 바꿀 수 있습니다.", confirm: null },
    reopen: { label: "다시 고치기", note: "작성 중으로 돌아가 문항을 고칩니다.", confirm: null },
    finalize: {
      label: "최종 완료",
      note: "준비 완료로 넘어갑니다.",
      confirm: "최종 완료하면 문항·묶음·채점 기준·강의자료가 잠기고 되돌릴 수 없습니다. 넘어갈까요?",
    },
    open: { label: "응시 열기", note: "학생이 학번·이름·시험ID로 들어올 수 있습니다.", confirm: "응시를 열면 학생이 들어올 수 있고 되돌릴 수 없습니다. 열까요?" },
    close: {
      label: "응시 닫기",
      note: "채점 중으로 넘어갑니다. 아직 쓰고 있는 학생의 답안은 지금 내용으로 제출됩니다.",
      confirm: "응시를 닫으면 아직 쓰고 있는 학생의 답안이 지금 내용으로 제출되고, 확인 질문도 하지 않습니다. 닫을까요?",
    },
    finish_grading: {
      label: "채점 완료",
      note: "점수를 더 바꿀 수 없습니다. 바꾸려면 [채점 중으로 되돌리기]를 누릅니다.",
      confirm: "채점 완료로 넘어가면 점수를 더 바꿀 수 없습니다. 넘어갈까요?",
    },
    back_to_checking: {
      label: "점검 중으로 되돌리기",
      note: "묶음을 다시 바꿀 수 있습니다. 만든 문항 번역은 지워지고, 다시 최종 완료한 뒤 새로 만듭니다.",
      confirm: "점검 중으로 되돌리면 만든 문항 번역과 개념어 대응표가 지워집니다. 되돌릴까요?",
    },
    back_to_ready: {
      label: "준비 완료로 되돌리기",
      note: "학생이 더 들어올 수 없습니다. 들어온 학생이 한 명도 없을 때만 됩니다.",
      confirm: "응시를 닫고 준비 완료로 되돌릴까요?",
    },
    back_to_open: {
      label: "응시 중으로 되돌리기",
      note: "학생이 다시 들어올 수 있습니다. 이미 제출된 답안은 그대로입니다. 답안지를 열거나 점수를 넣기 전에만 됩니다.",
      confirm: "응시 중으로 되돌리면 학생이 다시 들어올 수 있습니다. 이미 제출된 답안은 다시 열리지 않습니다. 되돌릴까요?",
    },
    back_to_grading: {
      label: "채점 중으로 되돌리기",
      note: "점수를 다시 바꿀 수 있습니다. 넣은 점수는 그대로 남습니다.",
      confirm: "채점 중으로 되돌릴까요? 점수 CSV의 학번·이름은 다시 채점 완료할 때까지 빠집니다.",
    },
  },
  closeAgain: (n: number) => `끝나지 않은 응시 ${n}개를 마저 끝냅니다.`,
  saveFirst: "저장하지 않은 고침이 있습니다. 먼저 저장해 주세요.",
  statusErrors: {
    invalid: BAD_REQUEST,
    not_found: EXAM_NOT_FOUND,
    conflict: "시험 상태가 그새 바뀌었습니다. 새로 고쳐 주세요.",
    ...failTexts("바꾸지"),
  },
  blockersTitle: "넘어가기 전에 갖출 것",
  blockers: {
    material_without_pages: (f: string) => `강의자료 ${f}에 쪽 정보가 없습니다. 지우고 다시 올려 주세요.`,
    materials_not_converted: "글자로 다 옮기지 않은 강의자료가 있습니다. 강의자료 칸에서 옮기기를 끝내 주세요.",
    translations_missing: (lang: string, n: number) => `${lang} 번역이 ${n}개 빠졌습니다 (제시문·질문·범위 안내·공통 확인 질문).`,
    unfinished_attempts: (n: number) => `끝나지 않은 응시가 ${n}개 있습니다. [응시 닫기]를 다시 눌러 마저 끝내 주세요.`,
    unscored_attempts: (n: number) => `점수를 다 넣지 않은 응시가 ${n}개 있습니다.`,
    attempt_records: "들어온 학생이 있어 되돌릴 수 없습니다. 문항이 풀리면 그 학생이 본 시험 조건이 남지 않습니다.",
    grading_started: "채점을 시작해서(점수 넣기·답안지 열기·하이라이트 나누기) 응시 중으로 되돌릴 수 없습니다.",
  },
  closeResult: (done: number, failed: number) =>
    failed > 0 ? `응시 ${done}개를 끝냈고 ${failed}개는 끝내지 못했습니다. [응시 닫기]를 다시 눌러 주세요.` : `끝나지 않은 응시 ${done}개를 끝냈습니다.`,
};
