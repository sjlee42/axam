import type { Missing } from "@/lib/professor/setup-core";
import { BAD_REQUEST, EXAM_NOT_FOUND, failTexts, NOT_LOGGED_IN, SAVE_FAILED } from "./common";

// 새 시험 만들기와 시험ID 바꾸기가 같이 쓴다.
const sharedExamCodeErrors = {
  bad_exam_code: "시험ID는 글자·숫자·-로 4~20자입니다.",
  code_taken: "다른 시험이 이미 쓰는 시험ID입니다 (대소문자는 가리지 않습니다).",
};

/** S1 교수 설정: 새 시험, 문항·묶음·채점 기준 폼, [선택 완료] 전에 채울 것, 시험ID. */
export const setupText = {
  // S1 교수 설정
  newExam: "새 시험",
  newExamTitle: "새 시험 만들기",
  examTitleLabel: "시험 제목",
  durationLabel: "시험 시간 (분)",
  createExam: "만들기",
  createExamNote: "제목은 나중에 고칠 수 있습니다. 시험은 학생이 응시를 시작하기 전까지만 지울 수 있습니다.",
  createErrors: {
    invalid: "제목(200자 이내)과 시험 시간(1~600분)을 넣어 주세요.",
    ...sharedExamCodeErrors,
    error: "만들지 못했습니다. 잠시 뒤 다시 해 주세요.",
  },
  setupLink: "문항 설정",
  rosterLink: "학생 목록",
  setupTitle: "문항 설정",
  // 문항 설정 목차 (setup-outline.tsx)
  outlineLabel: "목차",
  outlineBasics: "제목·시간",
  outlineTranslations: "문항 번역",
  passageLabel: "제시문 (사례·자료)",
  passagePlaceholder: "제시문이 없으면 비워 두세요.",
  passageCodeButton: "코드 넣기",
  passageCodeTooLong: "글자 수 제한을 넘어 코드 블록을 넣지 못했습니다.",
  passageMarkdownHint: "코드는 ``` 로 감싸면 그대로 보입니다. 표도 쓸 수 있어요.",
  passagePreviewShow: "미리보기",
  passagePreviewHide: "미리보기 닫기",
  passagePreviewTitle: "학생 화면 미리보기",
  passagePreviewEmpty: "제시문이 비어 있습니다.",
  promptLabel: "질문",
  promptPreviewEmpty: "질문이 비어 있습니다.",
  promptMarkdownHint: "표는 마크다운으로 씁니다 (| 칸 | 칸 |). 미리보기로 학생 화면을 확인하세요.",
  // 소문항 순서대로 풀기 (exams.sequential_subquestions)
  sequentialTitle: "소문항 순서대로 풀기",
  sequentialSwitch: "소문항을 하나씩 열기",
  sequentialNote:
    "켜면 학생은 소문항을 순서대로 하나씩 풉니다. [이 소문항 내기]를 누르면 그 답안이 잠기고 다음 소문항이 열립니다. 뒤 소문항은 열리기 전까지 질문도 보이지 않고, 시험 AI는 지금 소문항에서만 쓸 수 있습니다. 시험 시간은 전체에 하나입니다.",
  sequentialLocked: "응시를 연 뒤에는 바꿀 수 없습니다.",
  sequentialSaving: "저장하는 중…",
  sequentialErrors: {
    invalid: BAD_REQUEST,
    not_found: EXAM_NOT_FOUND,
    locked: "응시를 연 뒤에는 바꿀 수 없습니다.",
    ...failTexts("순서대로 풀기를 저장하지"),
  },
  charLimitLabel: "분량 제한 (자)",
  aiLimitLabel: "시험 AI 질문 횟수",
  aiOff: "A 묶음은 시험 AI가 꺼져 있어 질문 횟수가 쓰이지 않습니다.",
  bundleLabel: "묶음",
  bundleNames: { A: "A 지식 재생", B: "B 적용·분석", C: "C 평가", D: "D 생성" },
  bundleNone: "아직 고르지 않음",
  allowedLabel: "AI가 해도 되는 것",
  forbiddenLabel: "AI가 하면 안 되는 것",
  nothing: "없음",
  typeGuide: "문제 유형 10가지 표 보기 (고를 때 보는 안내)",
  rubricLabel: "채점 기준 항목",
  rubricName: "이름",
  rubricDescription: "설명",
  rubricPoints: "배점",
  rubricTotal: (n: number) => `배점 합 ${n}점`,
  addRubric: "+ 기준 항목",
  rubricSplitLabel: "채점 기준을 문장으로 쓰고 AI로 나누기",
  rubricSplitNote: "AI가 항목(이름·설명·배점)으로 나눠 폼에 넣습니다. 제안일 뿐이라 고치거나 지운 뒤 저장해야 기준이 됩니다. 문장에 배점이 없으면 배점 칸은 비워 둡니다. 이 문장은 저장하지 않습니다.",
  rubricSplitButton: "AI로 나누기",
  rubricSplitting: "나누는 중…",
  rubricSplitChoose: (n: number) => `AI가 항목 ${n}개로 나눴습니다. 지금 있는 항목은 어떻게 할까요?`,
  rubricSplitReplace: "바꿔 넣기",
  rubricSplitAppend: "뒤에 덧붙이기",
  rubricSplitCancel: "넣지 않기",
  rubricSplitErrors: {
    failed: "나누지 못했습니다. 직접 입력하세요.",
    locked: "작성 중일 때만 나눌 수 있습니다.",
    not_logged_in: NOT_LOGGED_IN,
  },
  rubricAiBadge: "AI 제안",
  followupLabel: "공통 확인 질문",
  followupNote: "확인 질문을 만들지 못했을 때 이 질문을 냅니다. 소문항마다 2~3개를 넣어 주세요.",
  followupKinds: { reason: "근거 (왜 그렇게 썼는지)", condition_change: "조건 변화 (조건이 바뀌면)" },
  followupKindNotAllowed: "이 묶음에서는 쓸 수 없는 유형입니다",
  addFollowup: "+ 공통 확인 질문",
  addSubquestion: "+ 소문항",
  addQuestion: "+ 문항",
  remove: "지우기",
  moveUp: "위로",
  moveDown: "아래로",
  saveSetup: "저장",
  saving: "저장 중…",
  savedSetup: "저장했습니다.",
  unsavedSetup: "저장하지 않은 고침이 있습니다.",
  fieldInvalid: "값이 맞지 않는 칸이 있습니다. 빨간 칸을 고쳐 주세요.",
  setupErrors: {
    not_found: EXAM_NOT_FOUND,
    invalid: "값이 맞지 않는 칸이 있습니다.",
    locked: "지금 상태에서는 바꿀 수 없습니다. 점검 중에는 묶음만 바꿀 수 있고, 준비 완료 뒤에는 잠깁니다.",
    stale: "다른 곳에서 이 시험이 바뀌었습니다. 새로 고친 뒤 다시 저장해 주세요 (지금 고친 내용은 사라집니다).",
    leak_checked: "누수 점검을 한 소문항은 지울 수 없습니다. 고치기만 할 수 있습니다.",
    followup_kind: "바꾼 묶음에서 쓸 수 없는 공통 확인 질문 유형이 있습니다. [다시 고치기]로 작성 중에 돌아가 질문을 고친 뒤 묶음을 바꿔 주세요.",
    not_logged_in: "로그인이 끊겼습니다. 다시 로그인해 주세요 (지금 고친 내용은 저장되지 않았습니다).",
    error: SAVE_FAILED,
  },
  lockedChecking: "점검 중입니다. 묶음만 바꿀 수 있습니다. 문항을 고치려면 [다시 고치기]로 작성 중으로 돌아가야 합니다.",
  lockedReady: (status: string) => `시험이 ${status} 상태라 문항·묶음·채점 기준이 잠겼습니다.`,
  missingTitle: "[선택 완료] 전에 채울 것",
  missingNone: "다 채웠습니다.",
  missing: {
    no_questions: () => "문항이 하나도 없습니다.",
    no_subquestions: (q: number) => `문항 ${q}: 소문항이 없습니다.`,
    empty_prompt: (q: number, s: number) => `문항 ${q}-${s}: 질문이 비어 있습니다.`,
    no_bundle: (q: number, s: number) => `문항 ${q}-${s}: 묶음을 고르지 않았습니다.`,
    no_rubric: (q: number, s: number) => `문항 ${q}-${s}: 채점 기준 항목이 없습니다.`,
    rubric_incomplete: (q: number, s: number, r: number) => `문항 ${q}-${s}: 기준 항목 ${r}의 이름이나 설명이 비어 있습니다.`,
    no_common_followup: (q: number, s: number) => `문항 ${q}-${s}: 공통 확인 질문이 없습니다.`,
    followup_kind_not_allowed: (q: number, s: number, f: number, bundle: string, kind: string) =>
      `문항 ${q}-${s}: 공통 확인 질문 ${f}의 유형(${kind})은 ${bundle} 묶음에서 쓸 수 없습니다.`,
  },

  // 시험ID (학생이 학번·이름과 함께 친다)
  examCodeLabel: "시험ID",
  examCodeHint: "학생이 학번·이름과 함께 넣고 들어옵니다. 글자·숫자·-로 4~20자, 대소문자는 가리지 않습니다. 준비 완료부터는 바꿀 수 없습니다.",
  examCodeLocked: "준비 완료부터는 시험ID를 바꿀 수 없습니다.",
  changeExamCode: "바꾸기",
  examCodeErrors: {
    invalid: BAD_REQUEST,
    ...sharedExamCodeErrors,
    not_found: EXAM_NOT_FOUND,
    locked: "준비 완료부터는 시험ID를 바꿀 수 없습니다.",
    ...failTexts("바꾸지"),
  } as Record<string, string>,

  /** [선택 완료] 전에 채울 것 한 줄. */
  missingLine(m: Missing): string {
    const M = setupText.missing;
    switch (m.kind) {
      case "no_questions":
        return M.no_questions();
      case "no_subquestions":
        return M.no_subquestions(m.q);
      case "rubric_incomplete":
        return M.rubric_incomplete(m.q, m.s, m.r);
      case "followup_kind_not_allowed":
        return M.followup_kind_not_allowed(m.q, m.s, m.f, setupText.bundleNames[m.bundle], setupText.followupKinds[m.followupKind]);
      default:
        return M[m.kind](m.q, m.s);
    }
  },
};
