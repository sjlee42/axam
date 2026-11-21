// 여러 기능의 오류 글이 같이 쓰는 문장.
export const NOT_LOGGED_IN = "로그인이 끊겼습니다. 다시 로그인해 주세요.";
export const BAD_REQUEST = "요청이 맞지 않습니다.";
export const EXAM_NOT_FOUND = "이 시험을 찾을 수 없습니다.";
export const ATTEMPT_NOT_FOUND = "이 응시를 찾을 수 없습니다.";
export const SAVE_FAILED = "저장하지 못했습니다. 잠시 뒤 다시 저장해 주세요.";

/** 서버 액션의 공통 실패(actions.ts Failed) 두 가지 글. what은 못한 일 ("적지", "바꾸지" 등). */
export const failTexts = (what: string) => ({
  not_logged_in: NOT_LOGGED_IN,
  error: `${what} 못했습니다. 잠시 뒤 다시 해 주세요.`,
});
