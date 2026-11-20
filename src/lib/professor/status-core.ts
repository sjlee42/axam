// 시험 상태 버튼 (구현순서 C-2, FRD 3·4·5·9절). next/*·server-only에 기대지 않는다. DB는 StatusRepo로 받는다.
//
//   작성 중 ─[선택 완료]→ 점검 중 ─[최종 완료]→ 준비 완료 ─[응시 열기]→ 응시 중 ─[응시 닫기]→ 채점 중 ─[채점 완료]→ 채점 완료
//      ▲                    │
//      └────[다시 고치기]───┘
//
// - 상태는 change_exam_status로만 바꾼다(서버 규칙 8). 지금 상태가 from일 때만 바뀐다: 두 번 누르면 두 번째는 conflict.
// - 넘어가기 전에 갖춰야 할 것(blockers)을 서버가 다시 센다. 화면이 보여 준 목록을 믿지 않는다.
// - [응시 닫기]는 아직 끝나지 않은 응시(응시 중·확인 질문 중·번역 확인)를 끝까지 넘긴다(구현순서 C-2). 마감은 학생의 다음 요청이 와야
//   처리되므로, 노트북을 닫은 학생의 응시가 그대로 남으면 채점할 수 없다(점수는 응시가 완료일 때만).
//   이미 채점 중인 시험에서 다시 누르면 남은 응시만 마저 끝낸다 (중간에 멈췄을 때).
import type { Database } from "../supabase/database.types";
import { missingForSelection, type Missing, type Rulebook, type SetupDoc } from "./setup-core";
import { isPositiveInt } from "../ids";
import { FOREIGN_LANGUAGES, isForeignLanguage, type ForeignLanguage } from "../languages";

type ExamStatus = Database["public"]["Enums"]["exam_status"];
type AttemptStatus = Database["public"]["Enums"]["attempt_status"];
type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export const EXAM_ACTIONS = {
  select_done: { from: "draft", to: "checking" },
  reopen: { from: "checking", to: "draft" },
  finalize: { from: "checking", to: "ready" },
  open: { from: "ready", to: "open" },
  close: { from: "open", to: "grading" },
  finish_grading: { from: "grading", to: "graded" },
} as const satisfies Record<string, { from: ExamStatus; to: ExamStatus }>;

export type ExamAction = keyof typeof EXAM_ACTIONS;

/** 지금 상태에서 누를 수 있는 버튼 (화면 순서). 채점 중의 [응시 닫기]는 남은 응시 마저 끝내기다. */
export function actionsFor(status: ExamStatus, unfinishedAttempts = 0): ExamAction[] {
  switch (status) {
    case "draft":
      return ["select_done"];
    case "checking":
      return ["reopen", "finalize"];
    case "ready":
      return ["open"];
    case "open":
      return ["close"];
    case "grading":
      return unfinishedAttempts > 0 ? ["close", "finish_grading"] : ["finish_grading"];
    case "graded":
      return [];
  }
}

export const UNFINISHED: readonly AttemptStatus[] = ["in_progress", "followup", "translation_check"];

export type Blocker =
  | { kind: "setup"; missing: Missing }
  | { kind: "no_materials" }
  | { kind: "material_without_pages"; fileName: string }
  /** 글자로 다 옮기지 않은(body null인 쪽이 있는) 강의자료가 있다. DB(change_exam_status)도 같은 것을 막는다. */
  | { kind: "materials_not_converted" }
  | { kind: "translations_missing"; language: ForeignLanguage; count: number }
  | { kind: "unfinished_attempts"; count: number }
  | { kind: "unscored_attempts"; count: number };

export type Readiness = {
  doc: SetupDoc;
  rules: Rulebook;
  /** pages = 쪽(절) 수, converted = 글자가 있는 쪽 수. */
  materials: { fileName: string; pages: number; converted: number }[];
  /** 언어별로 아직 없는 번역 수 (제시문·소문항 질문·범위 안내·공통 확인 질문). */
  missingTranslations: Record<ForeignLanguage, number>;
  attempts: { status: AttemptStatus; answers: number; scoredAnswers: number }[];
};

/** 넘어가기 전에 갖춰야 할 것. 빈 배열이면 넘어갈 수 있다. */
export function blockersFor(action: ExamAction, r: Readiness): Blocker[] {
  switch (action) {
    case "select_done":
    case "finalize": {
      // [최종 완료]도 다시 본다: 점검 중에 묶음을 바꿨을 수 있다 (A로 바꾸면 조건 변화 공통 질문이 안 맞는다).
      const out: Blocker[] = missingForSelection(r.doc, r.rules).map((missing) => ({ kind: "setup", missing }));
      // 시험 AI가 답하는 범위는 근거 자료 + 제시문이다(FRD 4절). 모든 소문항이 A(AI 꺼짐)면 근거 자료 없이도 된다.
      const aiOn = r.doc.questions.some((q) => q.subquestions.some((s) => s.bundle !== "A"));
      if (aiOn && r.materials.length === 0) out.push({ kind: "no_materials" });
      for (const m of r.materials) if (m.pages === 0) out.push({ kind: "material_without_pages", fileName: m.fileName });
      if (r.materials.some((m) => m.pages > 0 && m.converted < m.pages)) out.push({ kind: "materials_not_converted" });
      return out;
    }
    case "open": {
      // 외국어 응시자가 문항·범위 안내·공통 확인 질문을 볼 수 있어야 연다. 번역은 준비 완료 상태에서 만든다(문항 번역은 응시가 열리면 잠김).
      const out: Blocker[] = [];
      for (const language of FOREIGN_LANGUAGES) {
        const count = r.missingTranslations[language];
        if (count > 0) out.push({ kind: "translations_missing", language, count });
      }
      return out;
    }
    case "finish_grading": {
      const unfinished = r.attempts.filter((a) => UNFINISHED.includes(a.status)).length;
      const unscored = r.attempts.filter((a) => a.status === "completed" && a.scoredAnswers < a.answers).length;
      const out: Blocker[] = [];
      if (unfinished > 0) out.push({ kind: "unfinished_attempts", count: unfinished });
      if (unscored > 0) out.push({ kind: "unscored_attempts", count: unscored });
      return out;
    }
    case "reopen":
    case "close":
      return [];
  }
}

export type StatusResult =
  | { ok: true; finished?: { done: number; failed: number } }
  | { ok: false; reason: "invalid" | "not_found" | "conflict" }
  | { ok: false; reason: "not_ready"; blockers: Blocker[] };

export type StatusRepo = {
  /** 교수의 로그인 정보로 보이는 시험의 상태. 안 보이면 null. */
  findExam(examId: number): Promise<{ status: ExamStatus } | null>;
  readiness(examId: number): Promise<Readiness>;
  /**
   * change_exam_status (actor professor). 지금 상태가 from이 아니면 false.
   * 미리 본 뒤 그사이 글자 없는 자료가 생겼으면(예: [선택 완료]와 새 자료 올리기가 겹침) DB가 막는다: "materials_not_converted".
   */
  changeStatus(examId: number, from: ExamStatus, to: ExamStatus): Promise<boolean | "materials_not_converted">;
  /** 끝나지 않은 응시 번호. */
  unfinishedAttempts(examId: number): Promise<number[]>;
  /** 응시 하나를 완료까지 넘긴다 (finishAttemptOnClose). */
  finishAttempt(attemptId: number): Promise<void>;
  /** [선택 완료] 때 S1 작업 시간 기록을 끝낸다 (그 시험의 열린 기록이면). */
  endSetupSession?(examId: number, sessionId: number): Promise<void>;
};

export async function changeExamStatusCore(
  input: { examId: unknown; action: unknown; setupSessionId?: unknown },
  repo: StatusRepo,
): Promise<StatusResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.examId)) return { ok: false, reason: "invalid" };
  if (typeof input.action !== "string" || !Object.hasOwn(EXAM_ACTIONS, input.action)) return { ok: false, reason: "invalid" };
  const action = input.action as ExamAction;
  const examId = input.examId;
  const { from, to } = EXAM_ACTIONS[action];

  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };

  // 채점 중에 [응시 닫기]를 다시 누르면: 남은 응시만 마저 끝낸다.
  if (action === "close" && exam.status === "grading") {
    return { ok: true, finished: await finishAll(examId, repo) };
  }
  if (exam.status !== from) return { ok: false, reason: "conflict" };

  const blockers = blockersFor(action, await repo.readiness(examId));
  if (blockers.length > 0) return { ok: false, reason: "not_ready", blockers };

  const changed = await repo.changeStatus(examId, from, to);
  if (changed === "materials_not_converted") return { ok: false, reason: "not_ready", blockers: [{ kind: "materials_not_converted" }] };
  if (!changed) return { ok: false, reason: "conflict" };

  if (action === "select_done" && isPositiveInt(input.setupSessionId) && repo.endSetupSession) {
    // 상태는 이미 바뀌었다. 작업 시간 기록이 실패해도 버튼은 성공으로 돌려준다.
    try {
      await repo.endSetupSession(examId, input.setupSessionId);
    } catch (e) {
      console.error("status: could not end setup session", input.setupSessionId, e);
    }
  }
  if (action === "close") return { ok: true, finished: await finishAll(examId, repo) };
  return { ok: true };
}

/** 끝나지 않은 응시를 하나씩 끝낸다. 하나가 실패해도 나머지는 계속한다 (다시 누르면 남은 것만 한다). */
async function finishAll(examId: number, repo: StatusRepo): Promise<{ done: number; failed: number }> {
  let done = 0;
  let failed = 0;
  for (const attemptId of await repo.unfinishedAttempts(examId)) {
    try {
      await repo.finishAttempt(attemptId);
      done++;
    } catch (e) {
      console.error("close: could not finish attempt", attemptId, e);
      failed++;
    }
  }
  return { done, failed };
}

export type FinishRepo = {
  attempt(attemptId: number): Promise<{ status: AttemptStatus; language: ExamLanguage | null }>;
  /** translation_check_missed_at을 지금 시각으로. 이미 있으면 그대로 둔다 (translation-repo setMissed(true)와 같은 뜻). */
  markTranslationMissed(attemptId: number): Promise<void>;
  /** change_attempt_status (actor professor). 지금 상태가 from이 아니면 false. */
  changeStatus(attemptId: number, from: AttemptStatus, to: AttemptStatus): Promise<boolean>;
  /** 답안(isFollowup이면 확인 답변)을 문장으로 나눈다. 이미 나눴으면 아무것도 하지 않는다 (submit-core.splitIntoSentences). */
  split(attemptId: number, isFollowup: boolean): Promise<void>;
};

/**
 * [응시 닫기] 때 응시 하나를 완료까지 넘긴다. 학생 제출과 같은 순서(상태 함수 → 문장 나누기)를 따른다.
 * - 응시 중 → 확인 질문 중(지금 글로 제출) → 완료. 시험이 닫혔으니 확인 질문과 번역 확인은 하지 않는다.
 * - 외국어 응시를 확인 질문 중·번역 확인 중에서 완료로 넘기면 번역 확인을 마치지 않은 것이라 translation_check_missed_at을 적는다
 *   (교수 답안지의 "번역 확인 못 받음"). 상태를 바꾸기 전에 적는다: 바꾼 뒤 적다 실패하면 다시 눌러도 완료라 다시 적지 않는다.
 *   같은 때 학생이 번역 확인을 마쳐 상태 바꾸기가 지면 받은 학생에게도 남는데, 덜 받은 학생을 놓치는 것보다 낫다.
 * - 상태를 바꾸기 전에 매번 다시 읽는다: 학생의 마지막 요청이 같은 때에 상태를 바꿨을 수 있다.
 * - 입장 전·입장(시작 안 함)은 그대로 둔다. 답안 칸이 없어 채점할 것이 없다.
 */
export async function finishAttemptOnClose(attemptId: number, repo: FinishRepo): Promise<void> {
  for (let step = 0; step < 5; step++) {
    const { status, language } = await repo.attempt(attemptId);
    if ((status === "followup" || status === "translation_check") && isForeignLanguage(language)) await repo.markTranslationMissed(attemptId);
    switch (status) {
      case "issued":
      case "entered":
        return;
      case "in_progress":
        await repo.changeStatus(attemptId, "in_progress", "followup");
        break;
      case "followup":
        await repo.split(attemptId, false);
        await repo.changeStatus(attemptId, "followup", "completed");
        break;
      case "translation_check":
        await repo.changeStatus(attemptId, "translation_check", "completed");
        break;
      case "completed":
        // 학생 쪽 제출이 나누기 전에 멈췄을 수 있다 (다시 부르면 이어서 끝난다).
        await repo.split(attemptId, false);
        await repo.split(attemptId, true);
        return;
    }
  }
  throw new Error(`finishAttemptOnClose: attempt ${attemptId} did not reach completed`);
}
