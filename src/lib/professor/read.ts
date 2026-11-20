import "server-only";

import { connection } from "next/server";

import type { Database } from "../supabase/database.types";
import { createProfessorClient, type ProfessorClient } from "../supabase/professor";
import { resolveProfessor, type ProfessorAuthProblem } from "./auth-core";
import { cluesOpen, type Confidence } from "./confidence-core";
import type { ExportSource } from "./export-core";
import { splitAvailable } from "./highlights-core";
import { buildSetupDoc, type Rulebook, type SetupDoc } from "./setup-core";
import { buildSheetQuestions, type SheetQuestion } from "./sheet-core";
import { FOREIGN_LANGUAGES, neededSlots, rowKey } from "./translation-core";

// 교수 읽기 (구현순서 C-1). 교수의 로그인 정보로만 읽는다 (서버 규칙 3). RLS가 자기 시험만 보여 준다.
// 서버 열쇠를 여기서 쓰지 않는다. 로그인 세션 갱신은 src/proxy.ts가 한다.

export type Professor = { professorId: string; name: string; client: ProfessorClient };

export class ProfessorAuthError extends Error {
  constructor(readonly problem: ProfessorAuthProblem) {
    super(`professor auth: ${problem}`);
  }
}

/** 로그인한 교수를 돌려준다. 로그인은 됐지만 professors에 없으면 'not_professor'. 사용자 id는 auth.getClaims()의 sub. */
export async function requireProfessor(): Promise<Professor> {
  // 교수 화면은 응시·점수가 바뀌는 대로 보여야 하므로 미리 그리거나 캐시하지 않는다. 로그인 확인이 토큰 만료를 지금 시각과
  // 비교하는데, 이것을 미리 그리기(partialPrefetching)에서 돌리면 Next가 막는다.
  await connection();
  const client = await createProfessorClient();
  const result = await resolveProfessor({
    async getUserId() {
      const { data, error } = await client.auth.getClaims();
      if (error || !data?.claims?.sub) return null;
      return data.claims.sub;
    },
    async findProfessor(userId) {
      const { data, error } = await client.from("professors").select("name").eq("id", userId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  if (!result.ok) throw new ProfessorAuthError(result.problem);
  return { professorId: result.professorId, name: result.name, client };
}

export type ExamSummary = { id: number; title: string; status: Database["public"]["Enums"]["exam_status"]; createdAt: string };

/** 자기 시험 목록 (새 시험이 위). RLS가 자기 시험만 보여 주지만, 교수 번호로도 거른다. */
export async function listMyExams(professor: Professor): Promise<ExamSummary[]> {
  const { data, error } = await professor.client
    .from("exams")
    .select("id, title, status, created_at")
    .eq("professor_id", professor.professorId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  if (error) throw error;
  return data.map((e) => ({ id: e.id, title: e.title, status: e.status, createdAt: e.created_at }));
}

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];
type ExamLanguage = Database["public"]["Enums"]["exam_language"];

export type RosterRow = {
  attemptId: number;
  pseudonym: string;
  accessCode: string;
  status: AttemptStatus;
  language: ExamLanguage | null;
  scored: number;
  answers: number;
  /** 나눠 채점 비교 배정. null이면 배정 안 함 (화면은 하이라이트 켬). */
  highlightsOn: boolean | null;
};

/** 시험 하나의 응시자 목록 (가명, FRD 9절 "학생 목록"). 기본 정렬은 하지 않는다: 코드를 발급한 순서. 안 보이는 시험이면 null. */
export async function getExamRoster(
  professor: Professor,
  examId: number,
): Promise<{ exam: { id: number; title: string; status: Database["public"]["Enums"]["exam_status"] }; attempts: RosterRow[]; canSplit: boolean } | null> {
  if (!Number.isSafeInteger(examId) || examId <= 0) return null;
  const { data: exam, error } = await professor.client.from("exams").select("id, title, status").eq("id", examId).maybeSingle();
  if (error) throw error;
  if (!exam) return null;
  const { data: attempts, error: attemptsError } = await professor.client
    .from("attempts")
    .select("id, pseudonym, access_code, status, language, highlights_on, answers (id, scores (id)), work_sessions (stage)")
    .eq("exam_id", examId)
    .order("id");
  if (attemptsError) throw attemptsError;
  return {
    exam,
    canSplit: splitAvailable(exam.status, attempts.map(splitRow)),
    attempts: attempts.map((a) => ({
      attemptId: a.id,
      pseudonym: a.pseudonym,
      accessCode: a.access_code,
      status: a.status,
      language: a.language,
      answers: a.answers.length,
      scored: a.answers.filter((x) => x.scores.length > 0).length,
      highlightsOn: a.highlights_on,
    })),
  };
}

/** 나눌 수 있는지 볼 때 응시 한 줄 (highlights-core.splitAvailable). */
const splitRow = (a: { status: AttemptStatus; highlights_on: boolean | null; answers: { scores: unknown[] }[]; work_sessions: { stage: string }[] }) => ({
  completed: a.status === "completed",
  highlightsOn: a.highlights_on,
  scored: a.answers.some((w) => w.scores.length > 0),
  opened: a.work_sessions.some((w) => w.stage === "grading"),
});

export type AnswerSheet = {
  exam: { id: number; title: string; status: Database["public"]["Enums"]["exam_status"] };
  attempt: { attemptId: number; pseudonym: string; status: AttemptStatus; language: ExamLanguage | null; highlightsOn: boolean | null };
  questions: SheetQuestion[];
  /** 하이라이트 켬·끔을 아직 나눌 수 있는지 (그 시험 전체). 그렇다면 답안지를 열기 전에 고르게 한다 (열면 채점 기록이 생겨 못 나눈다). */
  splitOpen: boolean;
  /** 확신 전·후 (응시마다 한 쌍). */
  confidence: Confidence;
  /** 소문항 번호 → 단서. 채점할 수 있는 답안지에서 "전"을 적기 전에는 null (읽지도 보내지도 않는다, confidence-core). */
  clues: Map<number, SheetClues> | null;
  /** 외국어 응시의 원문·한국어 번역 (C-5-5). 한국어 응시면 null. */
  translation: SheetTranslation | null;
};

/** 문장 하나: 학생이 쓴 원문, 가장 최근 AI 번역(없으면 null), 번역 확인 줄(뜻이 달라졌다고 본 문장만). */
export type SheetSentence = {
  position: number;
  original: string;
  ko: string | null;
  check: { backTranslation: string; agrees: boolean | null; memo: string | null; memoKo: string | null } | null;
};

export type SheetTranslation = {
  /** 소문항 번호 → 답안 문장과 확인 답변 문장. 확인 답변은 단서가 닫혀 있으면 null (단서와 같이 연다). */
  bySubquestion: Map<number, { answer: SheetSentence[]; followup: SheetSentence[] | null }>;
  /** 번역이 없는 문장 수 ([번역 만들기]를 보일지). 단서가 닫혀 있어도 확인 답변 문장까지 센다. */
  missing: number;
};

/** 답안 한 칸의 단서: 시험 AI 대화(오래된 것부터)와 확인 질문·답변. 하이라이트·확인 답 일치는 C-5 뒤 항목에서 더한다. */
export type SheetClues = {
  aiTurns: { question: string; outcome: string; reason: string | null; reply: string | null; reported: boolean }[];
  followup: { kind: Database["public"]["Enums"]["followup_kind"]; question: string; quoted: string | null; answer: string | null } | null;
};

/** 응시 한 장의 답안지: 문항·채점 기준, 제출한 글(원문), 점수와 이력. 안 보이는 응시이거나 다른 시험의 응시면 null. */
export async function getAnswerSheet(professor: Professor, examId: number, attemptId: number): Promise<AnswerSheet | null> {
  if (![examId, attemptId].every((n) => Number.isSafeInteger(n) && n > 0)) return null;
  const db = professor.client;
  const { data: attempt, error } = await db
    .from("attempts")
    .select("id, pseudonym, status, language, highlights_on, exams!inner (id, title, status)")
    .eq("id", attemptId)
    .eq("exam_id", examId)
    .maybeSingle();
  if (error) throw error;
  if (!attempt) return null;

  const [questionsRes, answersRes] = await Promise.all([
    db
      .from("questions")
      .select("id, position, passage, subquestions (id, position, prompt, char_limit, rubric_items (id, position, name, description, points))")
      .eq("exam_id", examId),
    db.from("answers").select("id, subquestion_id, scores (id, points, memo, created_at)").eq("attempt_id", attemptId),
  ]);
  if (questionsRes.error) throw questionsRes.error;
  if (answersRes.error) throw answersRes.error;

  // 제출한 글 = 확인 답변이 아닌 가장 최근 줄. 수정 이력은 자동 저장마다 쌓여 길어지므로 칸마다 한 줄만 받는다.
  const bodies = await Promise.all(
    answersRes.data.map(async (a) => {
      const { data, error: revError } = await db
        .from("answer_revisions")
        .select("body")
        .eq("answer_id", a.id)
        .eq("is_followup", false)
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (revError) throw revError;
      return data?.body ?? "";
    }),
  );

  const questions = buildSheetQuestions({
    questions: questionsRes.data.map((q) => ({
      id: q.id,
      position: q.position,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        id: s.id,
        position: s.position,
        prompt: s.prompt,
        charLimit: s.char_limit,
        rubric: s.rubric_items.map((r) => ({ id: r.id, position: r.position, name: r.name, description: r.description, points: Number(r.points) })),
      })),
    })),
    answers: new Map(
      answersRes.data.map((a, i) => [
        a.subquestion_id,
        {
          answerId: a.id,
          body: bodies[i],
          scores: a.scores.map((s) => ({ id: s.id, points: Number(s.points), memo: s.memo, createdAt: s.created_at })),
        },
      ]),
    ),
  });

  const { data: confidenceRow, error: confidenceError } = await db
    .from("work_sessions")
    .select("confidence_before, confidence_after")
    .eq("attempt_id", attemptId)
    .eq("stage", "grading")
    .not("confidence_before", "is", null)
    .maybeSingle();
  if (confidenceError) throw confidenceError;
  const confidence: Confidence = { before: confidenceRow?.confidence_before ?? null, after: confidenceRow?.confidence_after ?? null };
  const open = cluesOpen(attempt.exams.status, attempt.status, confidence);
  let splitOpen = false;
  if (attempt.exams.status === "grading") {
    const { data: all, error: allError } = await db
      .from("attempts")
      .select("status, highlights_on, answers (scores (id)), work_sessions (stage)")
      .eq("exam_id", examId);
    if (allError) throw allError;
    splitOpen = splitAvailable(attempt.exams.status, all.map(splitRow));
  }

  return {
    exam: attempt.exams,
    attempt: { attemptId: attempt.id, pseudonym: attempt.pseudonym, status: attempt.status, language: attempt.language, highlightsOn: attempt.highlights_on },
    questions,
    splitOpen,
    confidence,
    clues: open ? await loadClues(db, answersRes.data) : null,
    translation: attempt.language === "en" || attempt.language === "zh" ? await loadTranslation(db, answersRes.data, open) : null,
  };
}

async function loadTranslation(db: ProfessorClient, answers: { id: number; subquestion_id: number }[], withFollowup: boolean): Promise<SheetTranslation> {
  const ids = answers.map((a) => a.id);
  const out: SheetTranslation = { bySubquestion: new Map(), missing: 0 };
  if (ids.length === 0) return out;
  const { data, error } = await db
    .from("sentences")
    .select("answer_id, is_followup, position, body, sentence_translations (id, body), translation_checks (back_translation, agrees, memo, memo_ko)")
    .in("answer_id", ids)
    .order("position");
  if (error) throw error;
  for (const a of answers) {
    const rows = data.filter((r) => r.answer_id === a.id);
    const toView = (r: (typeof rows)[number]): SheetSentence => {
      const c = r.translation_checks;
      return {
        position: r.position,
        original: r.body,
        ko: [...r.sentence_translations].sort((x, y) => y.id - x.id)[0]?.body ?? null,
        check: c ? { backTranslation: c.back_translation, agrees: c.agrees, memo: c.memo, memoKo: c.memo_ko } : null,
      };
    };
    const answer = rows.filter((r) => !r.is_followup).map(toView);
    const followup = rows.filter((r) => r.is_followup).map(toView);
    out.missing += [...answer, ...followup].filter((x) => x.ko === null).length;
    out.bySubquestion.set(a.subquestion_id, { answer, followup: withFollowup ? followup : null });
  }
  return out;
}

async function loadClues(db: ProfessorClient, answers: { id: number; subquestion_id: number }[]): Promise<Map<number, SheetClues>> {
  const ids = answers.map((a) => a.id);
  if (ids.length === 0) return new Map();
  const [turns, followups, followupAnswers] = await Promise.all([
    db.from("ai_turns").select("answer_id, question, outcome, reason, reply, ai_refusal_reports (ai_turn_id)").in("answer_id", ids).order("id"),
    db.from("followup_questions").select("answer_id, kind, body, sentences!followup_questions_sentence_id_answer_id_fkey (body)").in("answer_id", ids),
    // 확인 답변 = 확인 질문 칸의 가장 최근 줄. 칸마다 한 줄이면 되지만 자동 저장 줄이 적어(10분) 한 번에 받아 고른다.
    db.from("answer_revisions").select("id, answer_id, body").in("answer_id", ids).eq("is_followup", true).order("id"),
  ]);
  if (turns.error) throw turns.error;
  if (followups.error) throw followups.error;
  if (followupAnswers.error) throw followupAnswers.error;

  const lastAnswer = new Map<number, string>();
  for (const r of followupAnswers.data) lastAnswer.set(r.answer_id, r.body);
  const out = new Map<number, SheetClues>();
  for (const a of answers) {
    const f = followups.data.find((x) => x.answer_id === a.id);
    const quoted = f?.sentences as unknown as { body: string } | null | undefined;
    out.set(a.subquestion_id, {
      aiTurns: turns.data
        .filter((t) => t.answer_id === a.id)
        .map((t) => ({ question: t.question, outcome: t.outcome, reason: t.reason, reply: t.reply, reported: t.ai_refusal_reports !== null })),
      followup: f ? { kind: f.kind, question: f.body, quoted: quoted?.body ?? null, answer: lastAnswer.get(a.id) ?? null } : null,
    });
  }
  return out;
}

export type ExamSetup = {
  exam: { id: number; status: Database["public"]["Enums"]["exam_status"]; rulebookVersion: string };
  doc: SetupDoc;
  rules: Rulebook;
  materials: { id: number; fileName: string; kind: string; pages: number }[];
  /** 끝나지 않은 응시 수 (채점 중에 [응시 닫기]를 다시 보여 줄지). */
  unfinishedAttempts: number;
};

/** S1 설정 화면: 시험 제목·시간, 문항·소문항·채점 기준·공통 확인 질문, 그 시험이 쓰는 규칙표. 안 보이는 시험이면 null. */
export async function getExamSetup(professor: Professor, examId: number): Promise<ExamSetup | null> {
  if (!Number.isSafeInteger(examId) || examId <= 0) return null;
  const db = professor.client;
  const { data: exam, error } = await db
    .from("exams")
    .select("id, title, status, duration_minutes, rulebook_version, rulebooks (rules)")
    .eq("id", examId)
    .maybeSingle();
  if (error) throw error;
  if (!exam) return null;
  const [doc, materials, unfinished] = await Promise.all([
    loadSetupDoc(db, examId, { title: exam.title, durationMinutes: exam.duration_minutes }),
    db.from("materials").select("id, file_name, kind, material_pages (count)").eq("exam_id", examId).order("id"),
    db.from("attempts").select("id", { count: "exact", head: true }).eq("exam_id", examId).in("status", ["in_progress", "followup", "translation_check"]),
  ]);
  if (materials.error) throw materials.error;
  if (unfinished.error) throw unfinished.error;
  return {
    exam: { id: exam.id, status: exam.status, rulebookVersion: exam.rulebook_version },
    doc,
    rules: (exam.rulebooks as unknown as { rules: Rulebook }).rules,
    materials: materials.data.map((m) => ({ id: m.id, fileName: m.file_name, kind: m.kind, pages: m.material_pages[0]?.count ?? 0 })),
    unfinishedAttempts: unfinished.count ?? 0,
  };
}

/** 그 시험에 이미 있는 문항 번역의 자리 (translation-core rowKey). 교수의 로그인 정보로 읽는다. */
export async function existingTranslationKeys(db: ProfessorClient, doc: SetupDoc): Promise<Set<string>> {
  const ids = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null).join(",") || "0";
  const qIds = ids(doc.questions.map((q) => q.id));
  const sIds = ids(doc.questions.flatMap((q) => q.subquestions.map((s) => s.id)));
  const fIds = ids(doc.questions.flatMap((q) => q.subquestions.flatMap((s) => s.commonFollowups.map((f) => f.id))));
  const { data, error } = await db
    .from("content_translations")
    .select("question_id, subquestion_id, followup_sample_id, part, language")
    .or(`question_id.in.(${qIds}),subquestion_id.in.(${sIds}),followup_sample_id.in.(${fIds})`);
  if (error) throw error;
  return new Set(
    data.flatMap((t) =>
      t.language === "ko"
        ? []
        : [rowKey({ part: t.part as Parameters<typeof rowKey>[0]["part"], language: t.language, questionId: t.question_id, subquestionId: t.subquestion_id, followupSampleId: t.followup_sample_id })],
    ),
  );
}

/** 언어별로 빠진 문항 번역 수 (설정 화면의 [번역 만들기]). */
export async function getMissingTranslations(professor: Professor, doc: SetupDoc): Promise<Record<"en" | "zh", number>> {
  const have = await existingTranslationKeys(professor.client, doc);
  const slots = neededSlots(doc);
  const out = { en: 0, zh: 0 };
  for (const language of FOREIGN_LANGUAGES) out[language] = slots.filter((slot) => !have.has(rowKey({ ...slot, language }))).length;
  return out;
}

/** 저장된 설정 (교수의 로그인 정보로). write.ts의 점검 중 비교도 이것을 쓴다. */
export async function loadSetupDoc(db: ProfessorClient, examId: number, exam: { title: string; durationMinutes: number }): Promise<SetupDoc> {
  const { data, error } = await db
    .from("questions")
    .select(
      "id, position, passage, subquestions (id, position, prompt, char_limit, bundle, ai_question_limit, rubric_items (id, position, name, description, points), followup_samples (id, kind, body, is_common))",
    )
    .eq("exam_id", examId);
  if (error) throw error;
  return buildSetupDoc(
    exam,
    data.map((q) => ({
      id: q.id,
      position: q.position,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        id: s.id,
        position: s.position,
        prompt: s.prompt,
        charLimit: s.char_limit,
        bundle: s.bundle,
        aiQuestionLimit: s.ai_question_limit,
        rubric: s.rubric_items.map((r) => ({ id: r.id, position: r.position, name: r.name, description: r.description, points: Number(r.points) })),
        followups: s.followup_samples.map((f) => ({ id: f.id, kind: f.kind, body: f.body, isCommon: f.is_common })),
      })),
    })),
  );
}

/** 점수 CSV의 재료 (export-core). 안 보이는 시험이면 null. 상태 이름은 화면 글(statusLabel)로 바꿔 넣도록 부르는 쪽이 준다. */
export async function getScoresExport(
  professor: Professor,
  examId: number,
  statusLabel: (s: AttemptStatus) => string,
): Promise<{ title: string; source: ExportSource } | null> {
  if (!Number.isSafeInteger(examId) || examId <= 0) return null;
  const db = professor.client;
  const { data: exam, error } = await db.from("exams").select("id, title").eq("id", examId).maybeSingle();
  if (error) throw error;
  if (!exam) return null;
  const [questions, attempts, sessions] = await Promise.all([
    db.from("questions").select("id, position, subquestions (id, position)").eq("exam_id", examId),
    db.from("attempts").select("id, pseudonym, status, highlights_on, answers (subquestion_id, scores (id, points))").eq("exam_id", examId).order("id"),
    db
      .from("work_sessions")
      .select("attempt_id, confidence_before, confidence_after, attempts!inner (exam_id)")
      .eq("attempts.exam_id", examId)
      .eq("stage", "grading")
      .not("confidence_before", "is", null),
  ]);
  if (questions.error) throw questions.error;
  if (attempts.error) throw attempts.error;
  if (sessions.error) throw sessions.error;

  const byPos = (a: { position: number; id: number }, b: { position: number; id: number }) => a.position - b.position || a.id - b.id;
  const subquestions = [...questions.data]
    .sort(byPos)
    .flatMap((q) => [...q.subquestions].sort(byPos).map((s) => ({ subquestionId: s.id, questionPosition: q.position, position: s.position })));
  const confidence = new Map(sessions.data.map((w) => [w.attempt_id, { before: w.confidence_before, after: w.confidence_after }]));
  return {
    title: exam.title,
    source: {
      subquestions,
      attempts: attempts.data.map((a) => ({
        pseudonym: a.pseudonym,
        status: a.status,
        statusLabel: statusLabel(a.status),
        highlightsOn: a.highlights_on,
        confidence: confidence.get(a.id) ?? { before: null, after: null },
        scores: new Map(
          a.answers.flatMap((w) => {
            const latest = [...w.scores].sort((x, y) => x.id - y.id).at(-1);
            return latest ? [[w.subquestion_id, Number(latest.points)] as [number, number]] : [];
          }),
        ),
      })),
    },
  };
}
