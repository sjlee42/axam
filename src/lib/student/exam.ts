import "server-only";

import type { PageRef } from "../exam-ai/judge";
import type { Database } from "../supabase/database.types";

// 학생이 하는 일 전부 (서버 열쇠를 쓰는 두 곳 중 하나, 서버 규칙 5).
// 모든 함수는 먼저 requireStudentSession()으로 응시를 꺼낸다. 매개값에는 응시 번호·답안 칸 번호가 없다 (서버 규칙 1).
// 답안 칸은 (세션의 응시, 소문항)으로 서버가 찾는다. 다른 시험의 소문항이면 받지 않는다.
// 학생 화면이 읽는 표는 데이터구조 "서버 코드가 꼭 지킬 규칙" 2번의 목록뿐이다
// (판정·하이라이트·점수·번역문·sentences.is_human_part는 읽지 않는다).
// 상태는 change_attempt_status로만 바꾼다 (서버 규칙 8).

type ExamLanguage = Database["public"]["Enums"]["exam_language"];
type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

/** 학생 화면에 보내는 시험 내용. 응시 언어로 번역된 글이 있으면 그것을 넣는다. */
export type StudentExamView = {
  status: AttemptStatus;
  language: ExamLanguage | null;
  /** 서버 시각 기준 남은 초. 응시 중·확인 질문 중이 아니면 null. */
  remainingSeconds: number | null;
  questions: {
    position: number;
    passage: string;
    subquestions: {
      subquestionId: number;
      position: number;
      prompt: string;
      charLimit: number;
      /** 이 소문항에서 AI에 물어도 되는 것·안 되는 것 (규칙표 + 범위 안내 번역). A 묶음이면 AI 꺼짐. */
      aiScope: { enabled: boolean; allowed: string[]; forbidden: string[] };
      aiQuestionsLeft: number;
      latestBody: string;
      turns: { turnNo: number; question: string; outcome: "answered" | "refused" | "failed"; reply: string | null; citedPages: PageRef[] }[];
      followup: { body: string; latestAnswer: string } | null;
    }[];
  }[];
};

export type WriteResult = { ok: true } | { ok: false; reason: "past_deadline" | "wrong_stage" | "unknown_subquestion" };

export type AskResult =
  | { ok: true; outcome: "answered" | "refused"; reply: string; citedPages: PageRef[]; aiQuestionsLeft: number }
  | { ok: false; reason: "ai_off" | "no_questions_left" | "ai_unavailable" | "past_deadline" | "wrong_stage" | "unknown_subquestion" };

/** 입장 화면: 응시 언어 고르기 (한 번 고르면 고정, DB가 막는다). */
export async function chooseLanguage(language: ExamLanguage): Promise<WriteResult> {
  void language;
  throw new Error("not implemented: chooseLanguage (구현순서 B-2)");
}

/** 안내 확인 → 응시 중. 시작 시각은 상태 함수가 DB 시각으로 적는다. 답안 칸(answers)도 이때 만든다. */
export async function startExam(): Promise<WriteResult> {
  throw new Error("not implemented: startExam (구현순서 B-2)");
}

/** 지금 응시의 화면 내용. 다시 들어와도 이어 하기가 된다. */
export async function getExamView(): Promise<StudentExamView> {
  throw new Error("not implemented: getExamView (구현순서 B-2)");
}

/** 답안 자동 저장 (글 전체 한 줄 쌓기). 마감 + 15초를 넘기면 DB도 막는다. */
export async function saveAnswer(input: { subquestionId: number; body: string; pasted: boolean }): Promise<WriteResult> {
  void input;
  throw new Error("not implemented: saveAnswer (구현순서 B-2)");
}

/** 시험 AI에 묻기: 남은 횟수 먼저 보기 → 판정 함수 → 마감 확인(여유 없음) → ai_turns 한 줄 (서버 규칙 9). */
export async function askExamAi(input: { subquestionId: number; question: string }): Promise<AskResult> {
  void input;
  throw new Error("not implemented: askExamAi (구현순서 B-4)");
}

/** [AI 거절 신고]: 그 소문항의 몇 번째 대화인지로 가리킨다 (대화 번호를 요청에서 받지 않는다). 거절된 대화만 받는다 (서버 규칙 10). */
export async function reportRefusal(input: { subquestionId: number; turnNo: number }): Promise<WriteResult> {
  void input;
  throw new Error("not implemented: reportRefusal (구현순서 B-4)");
}

/** 제출 (버튼 또는 시간 끝): 상태 함수 → 문장 나누기 → 확인 질문 만들기 (데이터구조 "제출 처리 순서"). */
export async function submitAnswers(): Promise<WriteResult> {
  throw new Error("not implemented: submitAnswers (구현순서 B-3)");
}

/** 확인 답변 자동 저장. 확인 질문 시작 + 10분 + 15초를 넘기면 DB도 막는다. */
export async function saveFollowupAnswer(input: { subquestionId: number; body: string; pasted: boolean }): Promise<WriteResult> {
  void input;
  throw new Error("not implemented: saveFollowupAnswer (구현순서 B-5)");
}

/** 확인 질문 끝 (버튼 또는 10분 끝): 상태 함수 → 확인 답변 문장 나누기 → (외국어 응시자는) 번역 확인으로. */
export async function submitFollowup(): Promise<WriteResult> {
  throw new Error("not implemented: submitFollowup (구현순서 B-5)");
}
