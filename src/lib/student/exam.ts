import "server-only";

import { callClaude } from "../ai/claude";
import { getAnthropicClient } from "../ai/server";
import { judgeExamQuestion } from "../exam-ai/judge";
import { CURRENT_EXAM_AI_PROMPT } from "../exam-ai/prompt";
import { createAdminClient } from "../supabase/admin";
import type { Database } from "../supabase/database.types";
import {
  buildExamView,
  chooseLanguageCore,
  saveAnswerCore,
  startExamCore,
  type StudentExamView,
  type WriteResult,
} from "./exam-core";
import { askExamAiCore, reportRefusalCore, type AskRepo, type AskResult } from "./ask-core";
import { createAiCallLogger, createAskRepo, createRefusalRepo } from "./ask-repo";
import { createExamRepo, createSubmitRepo } from "./exam-repo";
import { catchUpSubmission, submitCore, submitOnTimeUpCore } from "./submit-core";
import { requireStudentSession } from "./session";

// 학생이 하는 일 전부 (서버 열쇠를 쓰는 두 곳 중 하나, 서버 규칙 5). 판단은 exam-core.ts, DB는 exam-repo.ts.
// 모든 함수는 먼저 requireStudentSession()으로 응시를 꺼낸다. 매개값에는 응시 번호·답안 칸 번호가 없다 (서버 규칙 1).
// 답안 칸은 (세션의 응시, 소문항)으로 서버가 찾는다. 다른 시험의 소문항이면 받지 않는다.
// 학생 화면이 읽는 표는 데이터구조 "서버 코드가 꼭 지킬 규칙" 2번의 목록뿐이다
// (판정·하이라이트·점수·번역문·sentences.is_human_part는 읽지 않는다).
// 상태는 change_attempt_status로만 바꾼다 (서버 규칙 8).

type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export type { StudentExamView, WriteResult } from "./exam-core";

export type { AskResult } from "./ask-core";

const repo = () => createExamRepo(createAdminClient());

/** 입장 화면: 응시 언어 고르기 (한 번 고르면 고정, DB도 막는다). */
export async function chooseLanguage(language: ExamLanguage): Promise<WriteResult> {
  return chooseLanguageCore(await requireStudentSession(), language, repo());
}

/** 안내 확인 → 응시 중. 시작 시각은 상태 함수가 DB 시각으로 적는다. 답안 칸(answers)도 이때 만든다. */
export async function startExam(): Promise<WriteResult> {
  return startExamCore(await requireStudentSession(), repo());
}

/** 지금 응시의 화면 내용. 다시 들어와도 이어 하기가 된다. 남은 시간은 서버 시각으로 센다. */
export async function getExamView(): Promise<StudentExamView> {
  let session = await requireStudentSession();
  // 시간이 끝났는데 아직 응시 중이면 서버가 제출하고, 문장 나누기에서 멈췄던 제출은 마저 한다.
  if (await catchUpSubmission(session, new Date(), createSubmitRepo(createAdminClient()))) {
    session = await requireStudentSession();
  }
  const content = await repo().loadExamContent(session.examId, session.attemptId);
  return buildExamView(session, content, new Date());
}

/** 답안 자동 저장 (글 전체 한 줄 쌓기). 마감 + 15초를 넘기면 서버도 DB도 막는다. */
export async function saveAnswer(input: { subquestionId: number; body: string; pasted: boolean }): Promise<WriteResult> {
  return saveAnswerCore(await requireStudentSession(), input, new Date(), repo());
}

/** 시험 AI에 묻기: 남은 횟수 먼저 보기 → 판정 함수 → 마감 확인(여유 없음) → ai_turns 한 줄 (서버 규칙 9). */
export async function askExamAi(input: { subquestionId: number; question: string }): Promise<AskResult> {
  const session = await requireStudentSession();
  const db = createAdminClient();
  const repo = withPdfCache(createAskRepo(db));
  const log = createAiCallLogger(db);
  const client = getAnthropicClient();
  return askExamAiCore(session, input, {
    repo,
    judge: (judgeInput, scope) => judgeExamQuestion(judgeInput, scope, { call: (req) => callClaude(req, { client, log }) }),
    prompt: CURRENT_EXAM_AI_PROMPT,
    now: () => new Date(),
  });
}

/**
 * 근거 자료 PDF는 시험 중에 바뀌지 않으므로(시험 내용 잠금) 서버 메모리에 둔다. 질문마다 Storage에서 받으면 느리다.
 * 실패한 받기는 남기지 않는다 (다음 질문이 다시 받는다).
 */
const pdfCache = new Map<number, Promise<string>>();
function withPdfCache(repo: AskRepo): AskRepo {
  return {
    ...repo,
    loadMaterialPdf(materialId) {
      let p = pdfCache.get(materialId);
      if (!p) {
        p = repo.loadMaterialPdf(materialId);
        pdfCache.set(materialId, p);
        p.catch(() => pdfCache.delete(materialId));
      }
      return p;
    },
  };
}

/** [AI 거절 신고]: 그 소문항의 몇 번째 대화인지로 가리킨다 (대화 번호를 요청에서 받지 않는다). 거절된 대화만 받는다 (서버 규칙 10). */
export async function reportRefusal(input: { subquestionId: number; turnNo: number }): Promise<WriteResult> {
  return reportRefusalCore(await requireStudentSession(), input, createRefusalRepo(createAdminClient()));
}

/** 제출 버튼: 상태 함수 → 문장 나누기 (데이터구조 "제출 처리 순서"). 확인 질문 만들기는 B-5. */
export async function submitAnswers(): Promise<WriteResult> {
  return submitCore(await requireStudentSession(), "student", createSubmitRepo(createAdminClient()));
}

/** 시간 끝: 화면의 타이머가 0이 되면 부른다. 서버 시각으로 마감이 지났을 때만 서버(system) 제출로 처리한다. */
export async function submitOnTimeUp(): Promise<WriteResult> {
  return submitOnTimeUpCore(await requireStudentSession(), new Date(), createSubmitRepo(createAdminClient()));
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
