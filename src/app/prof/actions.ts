"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { parseLoginForm } from "@/lib/professor/auth-core";
import { getExamSetup, ProfessorAuthError, requireProfessor } from "@/lib/professor/read";
import type { SetupDoc, SetupSaveFailure } from "@/lib/professor/setup-core";
import type { AssignResult, ExcludeResult } from "@/lib/professor/highlights-core";
import type { ConfidenceResult } from "@/lib/professor/confidence-core";
import type { DirectAskResult } from "@/lib/professor/direct-ask-core";
import type { ExtensionResult } from "@/lib/professor/extension-core";
import type { LeakDecideResult } from "@/lib/professor/leak-check-core";
import type { PrepareResult, RegisterResult } from "@/lib/professor/materials-core";
import type { RubricSplitResult } from "@/lib/professor/rubric-split-core";
import type { StatusResult } from "@/lib/professor/status-core";
import type { TranslateContentResult } from "@/lib/professor/translation-core";
import { addTimeExtensions } from "@/lib/professor/write/extension";
import { makeFollowupSamples, setFollowupCommon } from "@/lib/professor/write/followup-samples";
import { markDirectAsk, recordConfidence, saveScore, startGrading, writeDirectAskResult } from "@/lib/professor/write/grading";
import { assignHighlights, excludeHighlights } from "@/lib/professor/write/highlights";
import { decideLeakRun } from "@/lib/professor/write/leak-check";
import { deleteMaterial, prepareMaterialUpload, registerMaterial } from "@/lib/professor/write/materials";
import { changeExamCode, createExam, saveExamSetup, splitRubric } from "@/lib/professor/write/setup";
import { changeExamStatus, startSetupSession } from "@/lib/professor/write/status";
import { retranslateSentence, translateAttempt, translateExamContent } from "@/lib/professor/write/translation";
import { createProfessorClient } from "@/lib/supabase/professor";
import type { CommonResult, MakeSamplesResult } from "@/lib/professor/followup-samples-core";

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
  // 만든 시험이 없으면 바로 새 시험 만들기로. 방금 로그인한 정보로 읽는다 (RLS가 자기 시험만 센다). 세지 못하면 목록으로.
  const { count, error: countError } = await supabase.from("exams").select("id", { count: "exact", head: true });
  redirect(!countError && count === 0 ? "/prof/exams/new" : "/prof"); // try 밖에서 (redirect는 예외로 동작한다)
}

export async function logoutAction(): Promise<void> {
  const supabase = await createProfessorClient();
  await supabase.auth.signOut();
  redirect("/prof/login");
}

export type ScoreActionResult = { ok: true } | { ok: false; reason: "not_found" | "conflict" | "invalid" | "highlights_pending" | "not_logged_in" | "error" };

/** 점수 저장. 교수 확인·대상 확인은 professor/write/*가 매번 한다 (서버 액션은 proxy를 믿지 않는다). */
export async function saveScoreAction(input: { answerId: number; points: number; memo: string; workSessionId?: number }): Promise<ScoreActionResult> {
  try {
    const result = await saveScore(input);
    if (result.ok) refresh(); // 지금 점수·이력·학생 목록의 개수를 다시 그린다
    return result;
  } catch (e) {
    if (e instanceof ProfessorAuthError) return { ok: false, reason: "not_logged_in" };
    // 답안지 전체가 오류 화면으로 바뀌면 다른 칸에 넣어 둔 값이 사라진다. 그 칸에만 알린다.
    console.error("saveScoreAction", e);
    return { ok: false, reason: "error" };
  }
}

/** 답안지를 열면 화면이 부른다: 채점 시간 시작. 채점할 수 없는 응시면 기록하지 않는다. */
export async function startGradingAction(input: { attemptId: number }): Promise<{ workSessionId: number | null }> {
  try {
    const result = await startGrading(input);
    return { workSessionId: result.ok ? result.workSessionId : null };
  } catch (e) {
    if (!(e instanceof ProfessorAuthError)) console.error("startGradingAction", e);
    return { workSessionId: null };
  }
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
  let examId: number;
  try {
    const result = await createExam({ title, durationMinutes: duration.trim() === "" ? Number.NaN : Number(duration), examCode });
    if (!result.ok) return { error: result.reason, title, durationMinutes: duration, examCode };
    examId = result.examId;
  } catch (e) {
    if (e instanceof ProfessorAuthError) redirect("/prof/login");
    console.error("createExamAction", e);
    return { error: "error", title, durationMinutes: duration, examCode };
  }
  redirect(`/prof/exams/${examId}/setup`);
}

export type SetupActionResult = { ok: true; doc: SetupDoc } | { ok: false; reason: SetupSaveFailure | "not_logged_in" | "error" };

/** S1 저장. 성공하면 DB에서 다시 읽은 설정(새 줄의 번호 포함)을 돌려준다: 화면은 이것으로 바꿔 끼운다 (다음 저장이 같은 줄을 또 넣지 않게). */
export async function saveExamSetupAction(input: { examId: number; doc: SetupDoc }): Promise<SetupActionResult> {
  try {
    const result = await saveExamSetup(input);
    if (!result.ok) return result;
    const setup = await getExamSetup(await requireProfessor(), input.examId);
    if (!setup) return { ok: false, reason: "not_found" };
    refresh(); // 시험 목록의 제목 등
    return { ok: true, doc: setup.doc };
  } catch (e) {
    if (e instanceof ProfessorAuthError) return { ok: false, reason: "not_logged_in" };
    // 화면 전체가 오류 화면으로 바뀌면 고친 내용이 사라진다. 저장 칸에만 알린다.
    console.error("saveExamSetupAction", e);
    return { ok: false, reason: "error" };
  }
}

type Failed = { ok: false; reason: "not_logged_in" | "error" };

/** 교수 쓰기를 감싼다: 로그인이 끊겼으면 not_logged_in, 모르는 오류는 기록하고 error (화면 전체가 오류 화면으로 바뀌지 않게). */
async function guarded<T>(label: string, run: () => Promise<T>, after?: (r: T) => void): Promise<T | Failed> {
  try {
    const r = await run();
    after?.(r);
    return r;
  } catch (e) {
    if (e instanceof ProfessorAuthError) return { ok: false, reason: "not_logged_in" };
    console.error(label, e);
    return { ok: false, reason: "error" };
  }
}

const refreshIfOk = (r: { ok: boolean }) => {
  if (r.ok) refresh();
};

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

/** [AI로 나누기]: 채점 기준 문장 → 항목 제안. 저장하지 않으므로 다시 그리지 않는다 (화면이 폼에 넣는다). */
export async function splitRubricAction(input: { examId: number; sentence: string; passage: string; prompt: string }): Promise<RubricSplitResult | Failed> {
  return guarded("splitRubricAction", () => splitRubric(input));
}

export async function startSetupSessionAction(input: { examId: number }): Promise<{ sessionId: number | null }> {
  try {
    const r = await startSetupSession(input);
    return { sessionId: r.ok ? r.sessionId : null };
  } catch (e) {
    if (!(e instanceof ProfessorAuthError)) console.error("startSetupSessionAction", e);
    return { sessionId: null };
  }
}

/** 확신 전·후 적기. 적으면 답안지를 다시 그린다 (전을 적으면 서버가 단서를 보내기 시작한다). */
export async function recordConfidenceAction(input: { attemptId: number; phase: "before" | "after"; value: number }): Promise<ConfidenceResult | Failed> {
  return guarded("recordConfidenceAction", () => recordConfidence(input), refreshIfOk);
}

/** 하이라이트 켬·끔 나누기 (나눠 채점 비교). */
export async function assignHighlightsAction(input: { examId: number }): Promise<AssignResult | Failed> {
  return guarded("assignHighlightsAction", () => assignHighlights(input), refreshIfOk);
}

/** [하이라이트 없이 채점 (측정에서 제외)]: 하이라이트 만들기가 계속 실패하는 응시를 뺀다. 되돌릴 수 없다. */
export async function excludeHighlightsAction(input: { attemptId: number }): Promise<ExcludeResult | Failed> {
  return guarded("excludeHighlightsAction", () => excludeHighlights(input), refreshIfOk);
}

/** 문항 번역 만들기 (준비 완료). 개념어 대응표가 없으면 먼저 뽑고(최대 240초), 영어·중국어를 동시에 옮긴다(최대 30초). 한도는 setup/page.tsx maxDuration. */
export async function translateExamContentAction(input: { examId: number }): Promise<TranslateContentResult | Failed> {
  return guarded("translateExamContentAction", () => translateExamContent(input), (r) => {
    // 한 언어만 실패해도 다른 언어는 들어갔으므로 늘 다시 그린다
    if (r.ok || r.reason === "failed") refresh();
  });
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
