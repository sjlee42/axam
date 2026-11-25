import "server-only";

import { createClaudeCall } from "../ai/server";
import { runAttemptTranslation } from "../translation/attempt";
import { examGlossary } from "../translation/attempt-repo";
import { generateFollowupRound } from "../exam-ai/followup-round";
import { CURRENT_FOLLOWUP_ROUND_PROMPTS } from "../exam-ai/followup-round-prompt";
import { judgeExamQuestion } from "../exam-ai/judge";
import type { MaterialDoc } from "../exam-ai/materials";
import { CURRENT_EXAM_AI_PROMPT } from "../exam-ai/prompt";
import { translateSentences } from "../exam-ai/translate-answer";
import { ANSWER_TRANSLATION_PROMPT } from "../exam-ai/translate-prompt";
import { isForeignLanguage } from "../languages";
import { createAdminClient } from "../supabase/admin";
import type { ExamLanguage } from "../db-enums";
import {
  buildExamView,
  chooseLanguageCore,
  saveAnswerCore,
  startExamCore,
  submitSubquestionCore,
  type StudentExamView,
  type WriteResult,
} from "./exam-core";
import { askExamAiCore, reportRefusalCore, type AskRepo, type AskResult } from "./ask-core";
import { createAskRepo, createRefusalRepo } from "./ask-repo";
import { recordAwayCore, type AwayResult } from "./away-core";
import { createAwayRepo, createExamRepo, createSubmitRepo } from "./exam-repo";
import { prepareFollowupCore, saveFollowupAnswerCore, submitFollowupRoundCore, type PrepareResult } from "./followup-core";
import { createFollowupRepo, createFollowupWriteRepo } from "./followup-repo";
import { dedupeInFlight } from "./in-flight";
import {
  catchUpSubmission,
  splitIntoSentences,
  submitCore,
  submitFollowupCore,
  submitOnTimeUpCore,
} from "./submit-core";
import { requireStudentSession } from "./session";
import { prepareTranslationCheckCore, replyTranslationChecksCore, type TranslationCheckView } from "./translation-check-core";
import { createTranslationCheckRepo } from "./translation-repo";

// 학생이 하는 일 전부 (서버 열쇠를 쓰는 두 곳 중 하나). 판단은 exam-core.ts, DB는 exam-repo.ts.
// 모든 함수는 먼저 requireStudentSession()으로 응시를 꺼낸다. 매개값에는 응시 번호·답안 칸 번호가 없다.
// 답안 칸은 (세션의 응시, 소문항)으로 서버가 찾는다. 다른 시험의 소문항이면 받지 않는다.
// 학생 화면이 읽는 표는 exam-repo.ts 머리말의 목록뿐이다
// (판정·하이라이트·점수·번역문·sentences.is_human_part는 읽지 않는다).
// 상태는 change_attempt_status로만 바꾼다.

export type { StudentExamView, WriteResult } from "./exam-core";

export type { AskResult } from "./ask-core";

export type { PrepareResult } from "./followup-core";

export type { CheckItem, TranslationCheckView } from "./translation-check-core";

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

/**
 * [이 소문항 내기] (소문항 순서대로 풀기): 지금 열린 소문항을 잠그고 다음을 연다. 마지막이면 [제출]과 같다.
 * 순서는 DB 함수 submit_subquestion이 정하고, 두 번 눌러도 한 칸만 넘어간다.
 */
export async function submitSubquestion(input: { subquestionId: number }): Promise<WriteResult> {
  const db = createAdminClient();
  return submitSubquestionCore(await requireStudentSession(), input, new Date(), createExamRepo(db), createSubmitRepo(db));
}

/** 시험 AI에 묻기: 남은 횟수 먼저 보기 → 판정 함수 → 마감 확인(여유 없음) → ai_turns 한 줄. */
export async function askExamAi(input: { subquestionId: number; question: string }): Promise<AskResult> {
  const session = await requireStudentSession();
  const db = createAdminClient();
  const repo = withMaterialCache(createAskRepo(db));
  const call = createClaudeCall(db);
  return askExamAiCore(session, input, {
    repo,
    judge: (judgeInput, scope) => judgeExamQuestion(judgeInput, scope, { call }),
    prompt: CURRENT_EXAM_AI_PROMPT,
    now: () => new Date(),
  });
}

/**
 * 강의자료 글자는 시험 중에 바뀌지 않으므로(시험 내용 잠금) 서버 메모리에 둔다. 질문마다 300쪽을 DB에서 다시 읽지 않는다.
 * 실패한 읽기(덜 옮겨진 자료 포함)는 남기지 않는다 (다음 질문이 다시 읽는다).
 */
const materialCache = new Map<number, Promise<MaterialDoc["pages"]>>();
function withMaterialCache(repo: AskRepo): AskRepo {
  return {
    ...repo,
    loadMaterialPages(materialId, pageCount) {
      let p = materialCache.get(materialId);
      if (!p) {
        p = repo.loadMaterialPages(materialId, pageCount);
        materialCache.set(materialId, p);
        p.catch(() => materialCache.delete(materialId));
      }
      return p;
    },
  };
}

/** 창 벗어남 기록 하나 (나감·돌아옴). 화면은 결과를 보지 않는다: 실패해도 응시는 그대로다. route(app/exam/away/route.ts)에서 부른다. */
export async function recordAway(input: unknown): Promise<AwayResult> {
  return recordAwayCore(await requireStudentSession(), input, createAwayRepo(createAdminClient()));
}

/** [AI 거절 신고]: 그 소문항의 몇 번째 대화인지로 가리킨다 (대화 번호를 요청에서 받지 않는다). 거절된 대화만 받는다. */
export async function reportRefusal(input: { subquestionId: number; turnNo: number }): Promise<WriteResult> {
  return reportRefusalCore(await requireStudentSession(), input, createRefusalRepo(createAdminClient()));
}

/** 제출 버튼: 상태 함수 → 문장 나누기. 확인 질문 만들기는 prepareFollowup. */
export async function submitAnswers(): Promise<WriteResult> {
  return submitCore(await requireStudentSession(), "student", createSubmitRepo(createAdminClient()));
}

/** 시간 끝: 화면의 타이머가 0이 되면 부른다. 서버 시각으로 마감이 지났을 때만 서버(system) 제출로 처리한다. */
export async function submitOnTimeUp(): Promise<WriteResult> {
  return submitOnTimeUpCore(await requireStudentSession(), new Date(), createSubmitRepo(createAdminClient()));
}

/**
 * 확인 질문 준비 (시험 전체 3회): 열린 회차가 없으면 다음 회차 질문을 만든다 → 실패하면 공통 질문 → 질문 줄이 들어간 순간 그 회차의 5분 시작
 * (followup-core.ts). 3회를 다 냈으면 확인 질문을 끝낸다. AI를 기다리므로 서버 액션이 아니라 route(app/exam/followup/route.ts)에서 부른다.
 * 준비가 안 됐으면 화면이 잠시 뒤 다시 부른다.
 */
export async function prepareFollowup(): Promise<PrepareResult> {
  const session = await requireStudentSession();
  // 같은 응시의 준비가 이미 돌고 있으면 그 결과를 같이 기다린다 (탭 두 개, 개발 모드의 효과 두 번 실행).
  // 따로 돌리면 AI를 두 번 부른다. 서버가 여럿이면 서로 모르지만, 그때도 회차마다 질문은 한 줄만 들어간다(DB가 막는다).
  return dedupeInFlight(preparing, session.attemptId, () => runPrepare(session));
}

const preparing = new Map<number, Promise<PrepareResult>>();

async function runPrepare(session: Awaited<ReturnType<typeof requireStudentSession>>): Promise<PrepareResult> {
  const db = createAdminClient();
  const submitRepo = createSubmitRepo(db);
  const call = createClaudeCall(db);
  return prepareFollowupCore(session, {
    repo: createFollowupRepo(db),
    generate: (input, scope) => generateFollowupRound(input, scope, { call }),
    prompts: CURRENT_FOLLOWUP_ROUND_PROMPTS,
    splitAnswers: () => splitIntoSentences(session.attemptId, false, submitRepo),
    // 시작 시각이 막 적혔을 수 있으므로 세션을 다시 읽어 끝낸다
    finish: async () => {
      await submitFollowupCore(await requireStudentSession(), "system", submitRepo);
    },
    now: () => new Date(),
  });
}

/** 확인 답변 자동 저장 (지금 열린 회차). 그 회차 질문 시각 + 5분 + 15초를 넘기면 DB도 막는다. */
export async function saveFollowupAnswer(input: { round: number; body: string; pasted: boolean }): Promise<WriteResult> {
  return saveFollowupAnswerCore(await requireStudentSession(), input, new Date(), createFollowupWriteRepo(createAdminClient()));
}

/**
 * 회차 내기: [이 답 내기](button) 또는 회차 시간 끝(timeup, 서버 시각으로 5분이 지났을 때만). 3회차를 내면 확인 질문을 끝낸다
 * (상태 함수 → 확인 답변 문장 나누기. 외국어 응시자는 번역 확인으로 간다).
 */
export async function submitFollowupRound(input: { round: number; mode: "button" | "timeup" }): Promise<WriteResult> {
  const session = await requireStudentSession();
  const db = createAdminClient();
  const submitRepo = createSubmitRepo(db);
  return submitFollowupRoundCore(session, input, new Date(), createFollowupWriteRepo(db), async () =>
    submitFollowupCore(await requireStudentSession(), input.mode === "button" ? "student" : "system", submitRepo),
  );
}

/**
 * 번역 확인 화면을 열 때: 확인 줄이 없으면 답안·확인 답변을 옮기고 뜻이 달라진 문장을 찾는다 → 답할 줄을 돌려준다.
 * 한 칸이라도 실패하면 화면이 [다시 시도](retry: true)를 한 번 보인다. 답할 줄이 없으면 완료로 넘긴다. AI를 기다리므로 route(app/exam/translation/route.ts)에서 부른다.
 * 학생에게 가는 것은 원문과 역번역뿐이다 (한국어 번역문은 보내지 않는다).
 */
export async function prepareTranslationCheck(opts: { retry: boolean }): Promise<TranslationCheckView> {
  const session = await requireStudentSession();
  const db = createAdminClient();
  const repo = createTranslationCheckRepo(db, "system");
  return prepareTranslationCheckCore(
    session,
    repo,
    // 같은 응시의 번역이 이미 돌고 있으면 그것을 기다린다 (탭 두 개, 개발 모드의 효과 두 번 실행)
    () =>
      dedupeInFlight(translating, session.attemptId, () =>
        runAttemptTranslation(db, session.attemptId, { check: true }).then((r) => ({ failed: !r.ok || (!r.skipped && r.failed > 0) })),
      ),
    opts,
  );
}

const translating = new Map<number, Promise<{ failed: boolean }>>();

/** 번역 확인 답 (줄마다 내 뜻이 맞다/아니다 + 짧은 메모) → 메모를 한국어로 옮기고 완료로 넘긴다. */
export async function replyTranslationChecks(input: unknown): Promise<WriteResult> {
  const session = await requireStudentSession();
  const db = createAdminClient();
  const call = createClaudeCall(db);
  return replyTranslationChecksCore(session, input, createTranslationCheckRepo(db, "student"), async (memos) => {
    if (!isForeignLanguage(session.language)) return new Map();
    const r = await translateSentences(
      {
        prompt: ANSWER_TRANSLATION_PROMPT,
        language: session.language,
        glossary: (await examGlossary(db, session.examId)) ?? [],
        context: null,
        sentences: memos.map((m, i) => ({ position: i + 1, body: m.memo })),
      },
      { purpose: "translation", examId: session.examId, attemptId: session.attemptId },
      { call },
    );
    if (r.outcome === "failed") return new Map();
    const byPos = new Map(r.sentences.map((x) => [x.position, x.ko]));
    return new Map(memos.flatMap((m, i) => (byPos.has(i + 1) ? [[m.sentenceId, byPos.get(i + 1)!] as const] : [])));
  });
}
