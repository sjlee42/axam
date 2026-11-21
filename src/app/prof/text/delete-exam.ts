import { BAD_REQUEST, EXAM_NOT_FOUND, failTexts } from "./common";

/** 시험 지우기 (휴지통 버튼과 확인 창). */
export const deleteExamText = {
  deleteExam: "시험 지우기",
  deleteExamLabel: (title: string) => `${title} 시험 지우기`,
  deleteExamLocked: "학생이 응시한 기록이 있어 지울 수 없습니다. 이의제기에 대비해 기록을 남겨 둡니다.",
  deleteExamTitle: "시험을 지울까요?",
  deleteExamBody: (title: string) =>
    `‘${title}’ 시험의 문항·채점 기준·강의자료·누수 점검 결과와 발급한 응시 코드가 모두 지워집니다. 되돌릴 수 없습니다.`,
  deleteExamPassword: "확인을 위해 로그인 비밀번호를 넣어 주세요.",
  deleteExamCancel: "취소",
  deleteExamConfirm: "지우기",
  deleteExamPending: "지우는 중…",
  deleteExamErrors: {
    invalid: BAD_REQUEST,
    not_found: EXAM_NOT_FOUND,
    wrong_password: "비밀번호가 맞지 않습니다.",
    has_attempts: "학생이 응시한 기록이 있어 지울 수 없습니다.",
    ...failTexts("지우지"),
  },
};
