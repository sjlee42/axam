// 응시의 핵심 로직. DB는 ExamRepo로 받는다: 앱은 exam-repo.ts(서버 열쇠), 테스트는 가짜.
// 세션은 쿠키에서 꺼낸 것만 받는다. 요청에서 오는 번호는 소문항 번호뿐이고, 답안 칸은 (응시, 소문항)으로 찾는다.
// 요청 값은 브라우저에서 온 것이라 모양부터 확인한다 (Server Action은 누구나 보낼 수 있는 POST다).
import type { AttemptStatus, Bundle, ExamLanguage } from "../db-enums";
import type { BundleRules, PageRef } from "../exam-ai/judge";
import type { MaterialUnit } from "../exam-ai/materials";
import { DEADLINE_GRACE_SECONDS, FOLLOWUP_ROUNDS, followupRoundDeadline, isPastDeadline, remainingSeconds } from "../rules";
import { byPosition, countAnswered } from "./common";
import type { StudentSession } from "./session-core";
import { isPositiveInt } from "../ids";
import { isForeignLanguage, type ForeignLanguage } from "../languages";
import { isOpenForWriting, subquestionState, type LockOutcome, type SequenceGate, type SubquestionState } from "./sequential";
import { submitCore, type SubmitRepo } from "./submit-core";

type Translated = Partial<Record<ForeignLanguage, string>>;

/** 답안 한 칸의 글 상한. 분량 제한(예: 400자)은 경고만 하지만, 터무니없이 큰 글은 받지 않는다. */
export const MAX_ANSWER_CHARS = 10_000;

const LANGUAGES: readonly ExamLanguage[] = ["ko", "en", "zh"];

export type WriteResult =
  | { ok: true }
  | { ok: false; reason: "past_deadline" | "wrong_stage" | "unknown_subquestion" | "invalid_input" | "in_grace" | "subquestion_closed" };

export type TurnView = {
  turnNo: number;
  question: string;
  outcome: "answered" | "refused" | "failed";
  reply: string | null;
  citedPages: PageRef[];
  /** [AI 거절 신고]를 이미 눌렀는지 (거절된 대화만). */
  reported: boolean;
};

/** 화면을 만드는 데 필요한 시험 내용 + 이 응시의 답안 칸들. */
export type ExamContent = {
  /** 시험 시간(분). 연장은 응시마다 다르고 세션의 마감에 들어 있다. */
  durationMinutes: number;
  /** 시험이 내놓는 응시 외국어 (exams.foreign_languages). 언어 고르기 화면이 한국어와 이것만 보인다. */
  foreignLanguages: ForeignLanguage[];
  rules: Record<Bundle, BundleRules>;
  /** 소문항 순서대로 풀기 (exams.sequential_subquestions)와 지금 열린 소문항 (DB 함수 current_subquestion). */
  gate: SequenceGate;
  questions: {
    id: number;
    position: number;
    passage: string;
    passageTr: Translated;
    subquestions: {
      id: number;
      position: number;
      prompt: string;
      promptTr: Translated;
      scopeGuideTr: Translated;
      charLimit: number;
      bundle: Bundle | null;
      aiQuestionLimit: number;
    }[];
  }[];
  /** 답안 칸마다 최근 글과 AI 대화(오래된 것부터), [이 소문항 내기]로 잠갔는지. 남은 질문 수는 대화에서 센다. */
  answers: { subquestionId: number; latestBody: string | null; turns: TurnView[]; locked: boolean }[];
  /** 강의자료의 이름과 인용 단위 (인용 쪽·절 표시용). 원본과 쪽 글자는 학생 화면으로 보내지 않는다. */
  materials: { id: number; title: string; unit: MaterialUnit }[];
  /**
   * 확인 질문 회차 (회차 순). 질문(응시 언어), 인용한 답안 문장의 글(공통 질문이면 null), 그 회차의 최근 확인 답,
   * 인용한 소문항, 질문이 들어간 시각(그 회차 5분의 시작), 냈는지.
   */
  followupRounds: { round: number; subquestionId: number; question: string; quote: string | null; latestBody: string | null; createdAt: Date; submitted: boolean }[];
};

export type ExamRepo = {
  /** 시험이 내놓는 응시 외국어 (exams.foreign_languages). 한국어는 늘 내놓으므로 넣지 않는다. */
  offeredLanguages(examId: number): Promise<ForeignLanguage[]>;
  /** 언어가 비어 있을 때만 적는다. 적었으면 true. */
  setLanguage(attemptId: number, language: ExamLanguage): Promise<boolean>;
  /** 시험의 소문항마다 답안 칸을 만든다 (이미 있으면 그대로). */
  ensureAnswers(attemptId: number, examId: number): Promise<void>;
  changeStatus(attemptId: number, from: AttemptStatus, to: AttemptStatus): Promise<boolean>;
  /** 이 응시의 그 소문항 답안 칸. 다른 시험의 소문항이면 null. */
  findAnswer(attemptId: number, subquestionId: number): Promise<{ answerId: number; latestBody: string | null } | null>;
  /** 이 응시의 순서 상태 (순서대로 풀기 시험이면 지금 열린 소문항). */
  sequenceGate(attemptId: number, examId: number): Promise<SequenceGate>;
  /** 답안 줄 하나 쌓기. DB가 마감·단계·소문항 잠금으로 막으면 그 이유. */
  insertRevision(answerId: number, body: string, pasted: boolean): Promise<"ok" | "past_deadline" | "wrong_stage" | "subquestion_closed">;
  /** [이 소문항 내기] (DB 함수 submit_subquestion). 지금 열린 소문항이 아니면 subquestion_closed. */
  lockSubquestion(attemptId: number, subquestionId: number): Promise<LockOutcome | "past_deadline" | "wrong_stage" | "subquestion_closed">;
  loadExamContent(examId: number, attemptId: number): Promise<ExamContent>;
};

/** 학생 화면에 보내는 시험 내용. 응시 번호·가명·학번·이름은 넣지 않는다. */
export type StudentExamView = {
  status: AttemptStatus;
  language: ExamLanguage | null;
  /** 고를 수 있는 응시 언어: 한국어 + 시험이 내놓는 외국어. */
  languages: ExamLanguage[];
  durationMinutes: number;
  /** 서버 시각 기준 남은 초. 응시 중이 아니면 null. */
  remainingSeconds: number | null;
  /**
   * 소문항 순서대로 풀기일 때만 있다. current: 지금 열린 소문항이 시험 전체에서 몇 번째인지(1부터, 다 냈으면 null), total: 소문항 수.
   * 아직 열리지 않은 소문항은 지시문·제시문을 보내지 않는다 (화면에서 숨기기만 하면 개발자 도구로 보인다).
   */
  sequence: { current: number | null; total: number } | null;
  questions: {
    position: number;
    /** 이 문항의 소문항이 하나도 열리지 않았으면 빈 글 (순서대로 풀기). */
    passage: string;
    subquestions: {
      subquestionId: number;
      position: number;
      /**
       * open: 쓰는 중, submitted: 내서 읽기만, upcoming: 아직 안 열림. 꺼진 시험은 모두 open.
       * upcoming은 지시문·글·대화가 비어 온다. AI 범위(묶음 규칙)와 질문 횟수는 문제 내용이 아니라서 보낸다 (시작 전 안내가 소문항마다 보여 준다).
       */
      state: SubquestionState;
      prompt: string;
      charLimit: number;
      /** AI에 물어도 되는 것·안 되는 것. 외국어 응시는 범위 안내 번역(translatedGuide)을 보여 준다. A 묶음이면 꺼짐. */
      aiScope: { enabled: boolean; allowed: string[]; forbidden: string[]; translatedGuide: string | null };
      /** 이 소문항의 시험 AI 질문 횟수 (AI가 꺼졌으면 0). 화면은 '남은 질문 n / 이것'으로 보인다. */
      aiQuestionLimit: number;
      aiQuestionsLeft: number;
      latestBody: string;
      turns: TurnView[];
    }[];
  }[];
  /** 강의자료 이름과 단위, 자료 번호 순. 인용(citedPages)의 material_id를 "이름 · n쪽(절)"으로 보이는 데 쓴다. */
  materials: { materialId: number; title: string; unit: MaterialUnit }[];
  /**
   * 확인 질문 중일 때만 있다 (시험 전체 3회). 한 번에 한 회차만 보낸다: 지금 열린 회차가 없으면(다음 질문을 만드는 중) preparing.
   * 낸 회차의 질문·답과 다음 회차의 질문은 보내지 않는다. 인용 문장은 답안 원문 그대로, 질문과 소문항 지시문은 응시 언어다.
   */
  followup:
    | { stage: "preparing"; nextRound: number; total: number }
    | {
        stage: "round";
        round: number;
        total: number;
        /** 이 회차의 남은 초 (서버 시각 기준). */
        remainingSeconds: number;
        /** 인용한 소문항 (문항 번호·소문항 번호·지시문). manyQuestions면 화면이 문항 번호도 보인다. */
        questionPosition: number;
        position: number;
        manyQuestions: boolean;
        prompt: string;
        quote: string | null;
        question: string;
        latestBody: string;
      }
    | null;
};

const isLanguage = (v: unknown): v is ExamLanguage => typeof v === "string" && (LANGUAGES as string[]).includes(v);
export async function chooseLanguageCore(session: StudentSession, language: ExamLanguage, repo: ExamRepo): Promise<WriteResult> {
  if (!isLanguage(language)) return { ok: false, reason: "invalid_input" };
  if (session.status !== "entered") return { ok: false, reason: "wrong_stage" };
  if (session.language !== null) return session.language === language ? { ok: true } : { ok: false, reason: "wrong_stage" };
  // 교수가 꺼 둔 외국어는 고르지 못한다 (화면은 켠 언어만 보이지만 서버가 다시 확인한다. DB 트리거도 막는다).
  if (isForeignLanguage(language) && !(await repo.offeredLanguages(session.examId)).includes(language)) return { ok: false, reason: "invalid_input" };
  return (await repo.setLanguage(session.attemptId, language)) ? { ok: true } : { ok: false, reason: "wrong_stage" };
}

export async function startExamCore(session: StudentSession, repo: ExamRepo): Promise<WriteResult> {
  if (session.status === "in_progress") return { ok: true };
  if (session.status !== "entered" || session.language === null) return { ok: false, reason: "wrong_stage" };
  // 답안 칸을 먼저 만든다: 응시 중이 된 순간부터 저장이 들어올 수 있다.
  await repo.ensureAnswers(session.attemptId, session.examId);
  await repo.changeStatus(session.attemptId, "entered", "in_progress"); // false면 다른 탭이 먼저 시작함
  return { ok: true };
}

export async function saveAnswerCore(
  session: StudentSession,
  input: { subquestionId: number; body: string; pasted: boolean },
  now: Date,
  repo: ExamRepo,
): Promise<WriteResult> {
  if (
    !input ||
    typeof input !== "object" ||
    !isPositiveInt(input.subquestionId) ||
    typeof input.body !== "string" ||
    typeof input.pasted !== "boolean" ||
    input.body.length > MAX_ANSWER_CHARS
  ) {
    return { ok: false, reason: "invalid_input" };
  }
  if (session.status !== "in_progress") return { ok: false, reason: "wrong_stage" };
  if (isPastDeadline(now, session.deadline, DEADLINE_GRACE_SECONDS)) return { ok: false, reason: "past_deadline" };

  const [answer, gate] = await Promise.all([
    repo.findAnswer(session.attemptId, input.subquestionId),
    repo.sequenceGate(session.attemptId, session.examId),
  ]);
  if (!answer) return { ok: false, reason: "unknown_subquestion" };
  // 순서대로 풀기: 낸 소문항·아직 안 열린 소문항은 받지 않는다 (DB 트리거도 막는다)
  if (!isOpenForWriting(gate, input.subquestionId)) return { ok: false, reason: "subquestion_closed" };
  if (!input.pasted && input.body === (answer.latestBody ?? "")) return { ok: true };

  const result = await repo.insertRevision(answer.answerId, input.body, input.pasted);
  return result === "ok" ? { ok: true } : { ok: false, reason: result };
}

/**
 * [이 소문항 내기]: 지금 열린 소문항의 칸을 잠그고 다음 소문항을 연다. 마지막 소문항이면 이어서 제출한다 ([제출]과 같다).
 * 두 번 눌러도 한 칸만 넘어간다 (이미 잠긴 칸이면 DB가 아무것도 하지 않는다). 저장 전 글은 화면이 먼저 보낸다.
 */
export async function submitSubquestionCore(
  session: StudentSession,
  input: { subquestionId: number },
  now: Date,
  repo: ExamRepo,
  submitRepo: SubmitRepo,
): Promise<WriteResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.subquestionId)) return { ok: false, reason: "invalid_input" };
  // 마지막 소문항을 낸 요청이 먼저 제출까지 끝냈으면 두 번째 누름은 할 일이 없다
  if (session.status === "followup" || session.status === "translation_check" || session.status === "completed") return { ok: true };
  if (session.status !== "in_progress") return { ok: false, reason: "wrong_stage" };
  if (isPastDeadline(now, session.deadline, DEADLINE_GRACE_SECONDS)) return { ok: false, reason: "past_deadline" };

  const outcome = await repo.lockSubquestion(session.attemptId, input.subquestionId);
  if (outcome === "last") return submitCore(session, "student", submitRepo);
  if (outcome === "locked" || outcome === "already") return { ok: true };
  return { ok: false, reason: outcome };
}

function buildFollowup(content: ExamContent, now: Date, pick: (ko: string, tr: Translated) => string): StudentExamView["followup"] {
  const rounds = [...content.followupRounds].sort((a, b) => a.round - b.round);
  const last = rounds.at(-1);
  if (!last || last.submitted) return { stage: "preparing", nextRound: Math.min(rounds.length + 1, FOLLOWUP_ROUNDS), total: FOLLOWUP_ROUNDS };
  const question = content.questions.find((q) => q.subquestions.some((s) => s.id === last.subquestionId));
  const sub = question?.subquestions.find((s) => s.id === last.subquestionId);
  return {
    stage: "round",
    round: last.round,
    total: FOLLOWUP_ROUNDS,
    remainingSeconds: remainingSeconds(now, followupRoundDeadline(last.createdAt)) ?? 0,
    questionPosition: question?.position ?? 0,
    position: sub?.position ?? 0,
    manyQuestions: content.questions.length > 1,
    prompt: sub ? pick(sub.prompt, sub.promptTr) : "",
    quote: last.quote,
    question: last.question,
    latestBody: last.latestBody ?? "",
  };
}

export function buildExamView(session: StudentSession, content: ExamContent, now: Date): StudentExamView {
  const lang = session.language;
  const pick = (original: string, tr: Translated) => (isForeignLanguage(lang) ? (tr[lang] ?? original) : original);
  const answers = new Map(content.answers.map((a) => [a.subquestionId, a]));
  const ordered = [...content.questions].sort(byPosition).map((q) => ({ ...q, subquestions: [...q.subquestions].sort(byPosition) }));
  const stateOf = (subquestionId: number) => subquestionState(content.gate, subquestionId, answers.get(subquestionId)?.locked ?? false);
  const allSubs = ordered.flatMap((q) => q.subquestions);
  const currentIndex = allSubs.findIndex((s) => s.id === content.gate.currentSubquestionId);

  return {
    status: session.status,
    language: lang,
    languages: ["ko", ...content.foreignLanguages],
    durationMinutes: content.durationMinutes,
    remainingSeconds: session.status === "in_progress" ? remainingSeconds(now, session.deadline) : null,
    sequence: content.gate.sequential ? { current: currentIndex >= 0 ? currentIndex + 1 : null, total: allSubs.length } : null,
    questions: ordered.map((q) => ({
      position: q.position,
      passage: q.subquestions.some((s) => stateOf(s.id) !== "upcoming") ? pick(q.passage, q.passageTr) : "",
      subquestions: q.subquestions.map((s) => {
        const state = stateOf(s.id);
        const a = answers.get(s.id);
        const enabled = s.bundle !== null && s.bundle !== "A";
        const rules = s.bundle ? content.rules[s.bundle] : null;
        const aiScope = {
          enabled,
          allowed: enabled && rules ? rules.allowed : [],
          forbidden: enabled && rules ? rules.forbidden : [],
          translatedGuide: isForeignLanguage(lang) ? (s.scopeGuideTr[lang] ?? null) : null,
        };
        const aiQuestionLimit = enabled ? s.aiQuestionLimit : 0;
        const aiQuestionsLeft = Math.max(0, aiQuestionLimit - countAnswered(a?.turns ?? []));
        // 아직 안 열린 소문항: 지시문·분량·글·대화는 보내지 않는다
        if (state === "upcoming") {
          return { subquestionId: s.id, position: s.position, state, prompt: "", charLimit: 0, aiScope, aiQuestionLimit, aiQuestionsLeft, latestBody: "", turns: [] };
        }
        return {
          subquestionId: s.id,
          position: s.position,
          state,
          prompt: pick(s.prompt, s.promptTr),
          charLimit: s.charLimit,
          aiScope,
          aiQuestionLimit,
          aiQuestionsLeft,
          latestBody: a?.latestBody ?? "",
          turns: a?.turns ?? [],
        };
      }),
    })),
    materials: [...content.materials].sort((a, b) => a.id - b.id).map((m) => ({ materialId: m.id, title: m.title, unit: m.unit })),
    followup: session.status === "followup" ? buildFollowup(content, now, pick) : null,
  };
}

