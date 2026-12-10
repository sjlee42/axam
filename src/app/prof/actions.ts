"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import type { ForeignLanguage } from "@/lib/languages";
import { parseLoginForm } from "@/lib/professor/auth-core";
import { ProfessorAuthError, requireProfessor } from "@/lib/professor/read/auth";
import { getExamSetup } from "@/lib/professor/read/setup";
import type { SetupDoc, SetupSaveFailure } from "@/lib/professor/setup-core";
import type { ExcludeResult } from "@/lib/professor/highlights-core";
import type { DirectAskResult } from "@/lib/professor/direct-ask-core";
import type { ExtensionResult } from "@/lib/professor/extension-core";
import type { LeakDecideResult } from "@/lib/professor/leak-check-core";
import type { PrepareResult, RegisterResult } from "@/lib/professor/materials-core";
import type { RubricSplitResult } from "@/lib/professor/rubric-split-core";
import type { StatusResult } from "@/lib/professor/status-core";
import type { TranslateContentResult } from "@/lib/professor/translation-core";
import type { SetExamLanguagesResult } from "@/lib/professor/exam-languages-core";
import { setExamLanguages } from "@/lib/professor/write/exam-languages";
import type { SetExamSequentialResult } from "@/lib/professor/exam-sequential-core";
import { setExamSequential } from "@/lib/professor/write/exam-sequential";
import { addTimeExtensions } from "@/lib/professor/write/extension";
import { makeFollowupSamples, setFollowupCommon } from "@/lib/professor/write/followup-samples";
import { markDirectAsk, saveScores, startGrading, writeDirectAskResult } from "@/lib/professor/write/grading";
import { excludeHighlights } from "@/lib/professor/write/highlights";
import type { AfterExamRunResult } from "@/lib/professor/after-exam-run-core";
import { runAfterExam } from "@/lib/professor/write/after-exam";
import { decideLeakRun } from "@/lib/professor/write/leak-check";
import { deleteMaterial, prepareMaterialUpload, registerMaterial } from "@/lib/professor/write/materials";
import { deleteExam } from "@/lib/professor/write/exams";
import type { DeleteExamResult } from "@/lib/professor/exam-delete-core";
import { changeExamCode, createExam, saveExamSetup, splitRubric } from "@/lib/professor/write/setup";
import { changeExamStatus, startSetupSession } from "@/lib/professor/write/status";
import { retranslateSentence, translateAttempt, translateExamContent } from "@/lib/professor/write/translation";
import { createProfessorClient } from "@/lib/supabase/professor";
import type { CommonResult, MakeSamplesResult } from "@/lib/professor/followup-samples-core";
import { parseScoreNext, scoreNextPath, type SaveScoresResult, type ScoreItemInput, type ScoreNext } from "@/lib/professor/grading-core";
import { demoActive } from "@/lib/demo/config";

import { leaveDemo } from "../demo-actions";

/** 교수 쓰기가 예외로 끝났을 때의 결과: 로그인이 끊겼거나(not_logged_in) 모르는 오류(error). */
type Failed = { ok: false; reason: "not_logged_in" | "error" };

/**
 * 교수 쓰기를 감싼다: 예외는 fail의 값으로 바꾼다 (화면 전체가 오류 화면으로 바뀌지 않게).
 * 로그인이 끊긴 것(ProfessorAuthError)은 fail(true), 모르는 오류는 기록하고 fail(false). fail은 redirect해도 된다 (try 밖이다).
 */
async function guardedWith<T, F>(label: string, run: () => Promise<T>, fail: (loggedOut: boolean) => F): Promise<T | F> {
  try {
    return await run();
  } catch (e) {
    const loggedOut = e instanceof ProfessorAuthError;
    if (!loggedOut) console.error(label, e);
    return fail(loggedOut);
  }
}

/** 실패를 Failed로 돌려주는 guardedWith. after는 run이 돌려준 결과로 불린다 (다시 그릴지 정한다). */
async function guarded<T>(label: string, run: () => Promise<T>, after?: (r: T) => void): Promise<T | Failed> {
  return guardedWith(
    label,
    async () => {
      const r = await run();
      after?.(r);
      return r;
    },
    (loggedOut): Failed => ({ ok: false, reason: loggedOut ? "not_logged_in" : "error" }),
  );
}

const refreshIfOk = (r: { ok: boolean }) => {
  if (r.ok) refresh();
};

/** 틀렸을 때 이메일은 돌려준다 (폼이 비워지므로 다시 채운다). 비밀번호는 돌려주지 않는다. */
export type LoginState = { error: "invalid" | "failed" | null; email: string };

/** 교수 로그인 (이메일 + 비밀번호). 틀린 이유는 가려서 알려 준다 (없는 계정인지 틀린 비밀번호인지 말하지 않는다). */
export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const input = parseLoginForm(form);
  const typed = form.get("email");
  const email = typeof typed === "string" ? typed.slice(0, 254) : "";
  if (!input) return { error: "invalid", email };
  const supabase = await createProfessorClient();
  const { error } = await supabase.auth.signInWithPassword(input);
  if (error) return { error: "failed", email };
  // 로그인하면 시연용 LMS의 개설 과목 목록으로 간다 (과목 → 학습활동 '시험'에서 시험을 만들거나 관리한다).
  redirect("/lms"); // try 밖에서 (redirect는 예외로 동작한다)
}

export async function logoutAction(): Promise<void> {
  if (demoActive()) await leaveDemo();
  const supabase = await createProfessorClient();
  await supabase.auth.signOut();
  redirect("/prof/login");
}

export type ScoresActionResult = SaveScoresResult | Failed;

/**
 * 점수 칸 [저장]: 한 응시의 바뀐 칸들을 한 번에 넣는다. 교수 확인·대상 확인은 professor/write/*가 매번 한다 (서버 액션은 proxy를 믿지 않는다).
 * 답안지 전체가 오류 화면으로 바뀌면 넣어 둔 값이 사라진다. 결과는 칸마다 돌려주고 화면이 그 칸에 알린다.
 * 한 칸이라도 넣었으면 지금 화면(점수·이력·이동 줄)을 다시 그린다. 모두 넣었고 next가 있으면 그다음 그 화면으로 간다:
 * refresh를 redirect 앞에 둔다 (뒤로 가기로 돌아왔을 때 이 답안지가 저장 전 모습으로 보이지 않게). redirect는 guarded 밖에서 (예외로 동작한다).
 */
export async function saveScoresAction(input: { items: ScoreItemInput[]; workSessionId?: number; next?: ScoreNext }): Promise<ScoresActionResult> {
  const next = parseScoreNext(input?.next);
  if (next === "invalid") return { ok: false, reason: "bad_request" };
  const r = await guarded(
    "saveScoresAction",
    () => saveScores({ items: input?.items, workSessionId: input?.workSessionId }),
    (r) => {
      if ("results" in r && r.results.some((x) => x.ok)) refresh();
    },
  );
  if (r.ok && next) redirect(scoreNextPath(r.examId, next));
  return r;
}

/** 답안지를 열면 화면이 부른다: 채점 시간 시작. 채점할 수 없는 응시면 기록하지 않는다. */
export async function startGradingAction(input: { attemptId: number }): Promise<{ workSessionId: number | null }> {
  return guardedWith(
    "startGradingAction",
    async () => {
      const result = await startGrading(input);
      return { workSessionId: result.ok ? result.workSessionId : null };
    },
    () => ({ workSessionId: null }),
  );
}

export type CreateExamState = {
  error: "invalid" | "bad_exam_code" | "code_taken" | "error" | null;
  title: string;
  durationMinutes: string;
  examCode: string;
};

/** 새 시험 만들기 → 그 시험의 문항 설정 화면으로. */
export async function createExamAction(_prev: CreateExamState, form: FormData): Promise<CreateExamState> {
  const title = String(form.get("title") ?? "").slice(0, 300);
  const duration = String(form.get("durationMinutes") ?? "");
  const examCode = String(form.get("examCode") ?? "").slice(0, 100);
  const result = await guardedWith(
    "createExamAction",
    () => createExam({ title, durationMinutes: duration.trim() === "" ? Number.NaN : Number(duration), examCode }),
    (loggedOut) => {
      if (loggedOut) redirect("/prof/login");
      return { ok: false, reason: "error" } as const;
    },
  );
  if (!result.ok) return { error: result.reason, title, durationMinutes: duration, examCode };
  redirect(`/prof/exams/${result.examId}/setup`); // guardedWith 밖에서 (redirect는 예외로 동작한다)
}

export type SetupActionResult = { ok: true; doc: SetupDoc } | { ok: false; reason: SetupSaveFailure } | Failed;

/** S1 저장. 성공하면 DB에서 다시 읽은 설정(새 줄의 번호 포함)을 돌려준다: 화면은 이것으로 바꿔 끼운다 (다음 저장이 같은 줄을 또 넣지 않게). */
export async function saveExamSetupAction(input: { examId: number; doc: SetupDoc }): Promise<SetupActionResult> {
  // 화면 전체가 오류 화면으로 바뀌면 고친 내용이 사라진다. 저장 칸에만 알린다. 성공하면 시험 목록의 제목 등을 다시 그린다.
  return guarded(
    "saveExamSetupAction",
    async (): Promise<{ ok: true; doc: SetupDoc } | { ok: false; reason: SetupSaveFailure }> => {
      const result = await saveExamSetup(input);
      if (!result.ok) return result;
      const setup = await getExamSetup(await requireProfessor(), input.examId);
      if (!setup) return { ok: false, reason: "not_found" };
      return { ok: true, doc: setup.doc };
    },
    refreshIfOk,
  );
}

export async function changeExamStatusAction(input: { examId: number; action: string; setupSessionId?: number }): Promise<StatusResult | Failed> {
  // [응시 닫기]는 실패한 응시가 있어도 상태는 바뀌었으므로 늘 다시 그린다.
  return guarded("changeExamStatusAction", () => changeExamStatus(input), (r) => {
    if (r.ok || input.action === "close") refresh();
  });
}

/** 시험ID 바꾸기 (작성 중·점검 중). */
export async function changeExamCodeAction(input: { examId: number; examCode: string }): Promise<Awaited<ReturnType<typeof changeExamCode>> | Failed> {
  return guarded("changeExamCodeAction", () => changeExamCode(input), refreshIfOk);
}

export async function prepareMaterialUploadAction(input: { examId: number; fileName: string; size: number }): Promise<PrepareResult | Failed> {
  return guarded("prepareMaterialUploadAction", () => prepareMaterialUpload(input));
}

export async function registerMaterialAction(input: { examId: number; path: string; fileName: string; kind: string }): Promise<RegisterResult | Failed> {
  return guarded("registerMaterialAction", () => registerMaterial(input), refreshIfOk);
}

export async function deleteMaterialAction(input: { examId: number; materialId: number }) {
  return guarded("deleteMaterialAction", () => deleteMaterial(input), refreshIfOk);
}

/**
 * 시험 지우기 (휴지통 버튼 → 확인 창 → 교수 비밀번호). 비밀번호는 서버가 다시 확인한다. 응시 기록이 있으면 거부한다.
 * 다시 그리기는 화면이 한다 (목록은 새로 그리고, 시험 화면은 목록으로 옮긴다. 여기서 다시 그리면 지운 시험 화면이 잠깐 '찾을 수 없음'이 된다).
 */
export async function deleteExamAction(input: { examId: number; password: string }): Promise<DeleteExamResult | Failed> {
  return guarded("deleteExamAction", () => deleteExam(input));
}

/** [AI로 나누기]: 채점 기준 문장 → 항목 제안. 저장하지 않으므로 다시 그리지 않는다 (화면이 폼에 넣는다). */
export async function splitRubricAction(input: { examId: number; sentence: string; passage: string; prompt: string }): Promise<RubricSplitResult | Failed> {
  return guarded("splitRubricAction", () => splitRubric(input));
}

export async function startSetupSessionAction(input: { examId: number }): Promise<{ sessionId: number | null }> {
  return guardedWith(
    "startSetupSessionAction",
    async () => {
      const r = await startSetupSession(input);
      return { sessionId: r.ok ? r.sessionId : null };
    },
    () => ({ sessionId: null }),
  );
}

/** 학생 목록의 [하이라이트 만들기]: 끝난 응시마다 채점 기준에 맞춘 하이라이트와 확인 답 일치. 만든 게 있으면 다시 그린다. */
export async function runAfterExamAction(input: { examId: number }): Promise<AfterExamRunResult | Failed> {
  return guarded("runAfterExamAction", () => runAfterExam(input), refreshIfOk);
}

/** [하이라이트 없이 채점]: 하이라이트 만들기가 계속 실패하는 응시를 뺀다. 되돌릴 수 없다. */
export async function excludeHighlightsAction(input: { attemptId: number }): Promise<ExcludeResult | Failed> {
  return guarded("excludeHighlightsAction", () => excludeHighlights(input), refreshIfOk);
}

/** 문항 번역 만들기 (준비 완료). 개념어 대응표가 없으면 먼저 뽑고(최대 240초), 영어·중국어를 동시에 옮긴다(최대 30초). 한도는 setup/page.tsx maxDuration. */
/** 문항 번역 만들기: 교수가 토글로 고른 언어(languages)만 옮긴다. 값 검사는 translation-core가 한다. */
export async function translateExamContentAction(input: { examId: number; languages: ForeignLanguage[] }): Promise<TranslateContentResult | Failed> {
  return guarded("translateExamContentAction", () => translateExamContent(input), (r) => {
    // 한 언어만 실패해도 다른 언어는 들어갔으므로 늘 다시 그린다
    if (r.ok || r.reason === "failed") refresh();
  });
}

/** 응시 언어 저장 (영어·중국어 켜기·끄기, 한국어는 늘). 응시를 연 뒤면 locked. 저장했으면 다시 그린다 ([응시 열기] 조건과 번역 칸이 바뀐다). */
export async function setExamLanguagesAction(input: { examId: number; languages: ForeignLanguage[] }): Promise<SetExamLanguagesResult | Failed> {
  return guarded("setExamLanguagesAction", () => setExamLanguages(input), refreshIfOk);
}

/** 소문항 순서대로 풀기 켬/끔. 응시를 연 뒤면 locked. 저장했으면 다시 그린다. */
export async function setExamSequentialAction(input: { examId: number; on: boolean }): Promise<SetExamSequentialResult | Failed> {
  return guarded("setExamSequentialAction", () => setExamSequential(input), refreshIfOk);
}

/** 답안지의 [번역 만들기]: 끝난 외국어 응시에서 번역이 빠진 문장만 옮긴다. 넣은 게 있으면 다시 그린다. */
export async function translateAttemptAction(input: { examId: number; attemptId: number }): Promise<Awaited<ReturnType<typeof translateAttempt>> | Failed> {
  return guarded("translateAttemptAction", () => translateAttempt(input), (r) => {
    if (r.ok) refresh();
  });
}

/** 답안지의 [다시 번역]: 문장 하나를 다른 방식으로 한 번 더 옮긴다. 넣었으면 다시 그린다 (앞 번역과 같이 보인다). */
export async function retranslateSentenceAction(input: { examId: number; attemptId: number; sentenceId: number }): Promise<Awaited<ReturnType<typeof retranslateSentence>> | Failed> {
  return guarded("retranslateSentenceAction", () => retranslateSentence(input), refreshIfOk);
}

/** 직접 물어볼 학생 체크 (이유 하나). 한 번 적으면 풀 수 없다. */
export async function markDirectAskAction(input: { attemptId: number; reason: string }): Promise<DirectAskResult | Failed> {
  return guarded("markDirectAskAction", () => markDirectAsk(input), refreshIfOk);
}

/** 직접 물어본 결과 한 줄 (한 번만). */
export async function writeDirectAskResultAction(input: { attemptId: number; reason: string; result: string }): Promise<DirectAskResult | Failed> {
  return guarded("writeDirectAskResultAction", () => writeDirectAskResult(input), refreshIfOk);
}

/** 시간 연장: 고른 응시마다 같은 분·사유로 한 줄씩 (한 명도 된다). 받을 수 없는 응시가 있으면 아무것도 넣지 않는다. */
export async function addTimeExtensionsAction(input: { examId: number; attemptIds: number[]; minutes: number; reason: string }): Promise<ExtensionResult | Failed> {
  return guarded("addTimeExtensionsAction", () => addTimeExtensions(input), refreshIfOk);
}

/** 누수 점검 회차에 교수의 선택 (그대로 두기·묶음 바꾸기·문항 고치기). 한 번 적으면 고칠 수 없다. */
export async function decideLeakRunAction(input: { runId: number; decision: string }): Promise<LeakDecideResult | Failed> {
  return guarded("decideLeakRunAction", () => decideLeakRun(input), refreshIfOk);
}

/** S2 [샘플 만들기]: 예시 답안과 확인 질문 샘플. 넣은 샘플이 목록에 나오도록 다시 그린다 (예시 답안은 응답으로만 보인다). */
export async function makeFollowupSamplesAction(input: { subquestionId: number }): Promise<MakeSamplesResult | Failed> {
  return guarded("makeFollowupSamplesAction", () => makeFollowupSamples(input), refreshIfOk);
}

export async function setFollowupCommonAction(input: { sampleId: number; isCommon: boolean }): Promise<CommonResult | Failed> {
  return guarded("setFollowupCommonAction", () => setFollowupCommon(input), refreshIfOk);
}
