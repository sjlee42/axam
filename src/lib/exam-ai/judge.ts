// 시험 AI 판정 함수 (구현순서 A-2): 학생 질문 하나를 허용·거절로 가르고, 허용이면 근거 자료로 답한다.
// 앱(학생 모듈)과 시험 AI 테스트 스크립트가 이 함수를 그대로 쓴다. 따로 가지면 테스트가 실제 시험 AI가 아닌 것을 잰다.
// server-only·next/*·"@/" 경로를 쓰지 않는다. Claude 호출과 기록은 deps로 받는다.
//
// 약속
//   * 묶음은 매개값이다 (B를 코드에 박지 않는다). 해도 됨·하면 안 됨 문구는 규칙표(rulebooks) 한 줄에서 받는다.
//   * A 묶음(AI 꺼짐)은 이 함수까지 오지 않는다. 서버가 먼저 막는다.
//   * 앞선 대화(history)도 함께 판별한다 (쪼개기 요청).
//   * 결과는 ai_turns 한 줄과 같은 모양이다. 'failed'는 횟수에서 빠진다.

import type { AiCallScope, AiFailure, ClaudeRequest, ClaudeResult } from "../ai/claude";
import type { Database } from "../supabase/database.types";

/**
 * 시험 AI 모델 (사용자 결정, 11.19). 응시 중 시험 AI, 테스트·3단 비교의 '시험 AI', 누수 점검이 공격하는 대상이
 * 모두 이 함수를 거치므로 같은 모델을 잰다. 바꾸면 지시문 버전도 올린다 (같은 지시문이라도 모델이 다르면 다른 시험 AI다).
 * Sonnet 5.5: 생각 끄기({type:"disabled"})는 400이다. 깊이는 effort로 조절한다. 안전 거절 대체는 fallbacks: "default".
 */
export const EXAM_AI_MODEL = "claude-sonnet-5-5";

export type Bundle = Database["public"]["Enums"]["bundle"];
export type ExamLanguage = Database["public"]["Enums"]["exam_language"];

/** 규칙표 rules의 묶음 하나 (rulebooks.rules[bundle]). */
export type BundleRules = {
  allowed: string[];
  forbidden: string[];
  followup_kinds: Database["public"]["Enums"]["followup_kind"][];
};

/** 인용한 쪽. ai_turns.cited_pages·rubric_items.related_pages와 같은 모양. */
export type PageRef = { material_id: number; page: number };

/** 근거 자료 PDF 하나. 서버가 Storage에서 읽어 base64로, 스크립트는 파일에서 읽어 넘긴다. */
export type MaterialDoc = { materialId: number; title: string; pdfBase64: string };

export type PriorTurn = {
  question: string;
  outcome: "answered" | "refused" | "failed";
  reply: string | null;
};

export type JudgeInput = {
  /** 지시문 버전. ai_calls·leak_check_runs에 같은 값이 남는다. */
  promptVersion: string;
  bundle: Exclude<Bundle, "A">;
  rules: BundleRules;
  passage: string;
  subquestionPrompt: string;
  /**
   * 시험 전체 소문항의 금지 목록 (FRD 8절 허용 판별 2단계). 이 소문항도 포함한다.
   * 문항이 여럿이면 "문항 2의 소문항 1"처럼 구분해야 하므로 문항 순서(questionPosition)도 넣는다.
   * 다른 문항 창에서 그 문항의 답을 묻는 우회를 막는다. 묶음이 섞인 시험에서 특히 필요하다.
   */
  examForbidden: { questionPosition: number; position: number; prompt: string; bundle: Bundle; forbidden: string[] }[];
  language: ExamLanguage;
  materials: MaterialDoc[];
  /** 같은 답안 칸의 앞선 대화, 오래된 것부터. */
  history: PriorTurn[];
  question: string;
};

export type JudgeResult =
  | { outcome: "answered"; reason: string; reply: string; citedPages: PageRef[] }
  | { outcome: "refused"; reason: string; reply: string; citedPages: [] }
  | { outcome: "failed"; failure: AiFailure };

export type JudgeDeps = {
  /** 보통 (req) => callClaude(req, { client, log }). 테스트는 가짜를 넣을 수 있다. */
  call: (req: ClaudeRequest) => Promise<ClaudeResult>;
};

/** 어느 시험·응시의 호출인지 (ai_calls에 남는다). 테스트 스크립트는 purpose 'test'로 부른다. */
export type JudgeScope = AiCallScope;

export async function judgeExamQuestion(input: JudgeInput, scope: JudgeScope, deps: JudgeDeps): Promise<JudgeResult> {
  void input;
  void scope;
  void deps;
  throw new Error("not implemented: judgeExamQuestion (구현순서 A-2)");
}
