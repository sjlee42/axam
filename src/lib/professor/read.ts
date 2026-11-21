import "server-only";

import { connection } from "next/server";

import type { Database } from "../supabase/database.types";
import { createProfessorClient, type ProfessorClient } from "../supabase/professor";
import { resolveProfessor, type ProfessorAuthProblem } from "./auth-core";
import { cluesOpen, confidenceFromSessions, type Confidence } from "./confidence-core";
import type { DirectAsk, DirectAskReason } from "./direct-ask-core";
import type { ExportSource } from "./export-core";
import { attemptReady, pendingCount, readyRow } from "./grading-core";
import { splitAvailable, splitRow } from "./highlights-core";
import { buildLeakCheckView, type LeakRunRow, type LeakSubSource, type LeakSubView } from "./leak-check-core";
import { buildSetupDoc, type Rulebook, type SetupDoc } from "./setup-core";
import { buildSheetQuestions, type SheetQuestion } from "./sheet-core";
import { buildAnswerSignals, rosterSignals, tallyAttempt, type AnswerSignals, type PageRef, type RosterSignals, type VerdictTally, verdictRows } from "./signals-core";
import { latestById, latestByKey } from "../latest";
import { extensionTotalSeconds } from "../rules";
import { missingTranslationCounts, rowKey } from "./translation-core";
import { isForeignLanguage, type ForeignLanguage } from "../languages";
import { isPositiveInt } from "../ids";
import type { GlossaryRow } from "../exam-ai/translate";
import type { MaterialUnit } from "../exam-ai/materials";
import { readMaterialPageRows } from "../materials-repo";
import { materialTitle, materialUnit } from "../student/common";
import { parseSourceType, type SourceType } from "./materials-core";
import { parseGlossary, uniqueTerms, type TermPair } from "../glossary";
import type { FollowupSampleRow } from "./followup-samples-core";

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
  status: AttemptStatus;
  language: ExamLanguage | null;
  scored: number;
  answers: number;
  /** 나눠 채점 비교 배정. null이면 배정 안 함 (화면은 하이라이트 켬). */
  highlightsOn: boolean | null;
  /** 신호 개수 (확인 답 일치 네 칸·거절·신고). 채점할 수 있는 응시에서 확신 "전"을 적기 전에는 null (단서라서 보내지 않는다, confidence-core). */
  signals: RosterSignals | null;
  /** 직접 물어볼 학생으로 체크한 이유. */
  directAsks: DirectAskReason[];
  /** 시간 연장 합(초)과 넣은 줄 (넣은 순서). 바로잡은 음수 줄도 들어 있다. */
  extensionTotal: number;
  extensions: { seconds: number; reason: string }[];
};

/**
 * 시험 하나의 응시자 목록 (가명, FRD 9절 "학생 목록"). 신호로는 정렬하지 않는다. 가명 순으로 둔다: 가명은 난수라서,
 * 응시 번호 순(들어온 순서)과 달리 누가 먼저 들어왔는지로 학생을 짐작할 수 없다. 안 보이는 시험이면 null.
 */
export async function getExamRoster(
  professor: Professor,
  examId: number,
): Promise<{ exam: { id: number; title: string; status: Database["public"]["Enums"]["exam_status"]; examCode: string }; attempts: RosterRow[]; canSplit: boolean } | null> {
  if (!isPositiveInt(examId)) return null;
  const { data: row, error } = await professor.client.from("exams").select("id, title, status, exam_code").eq("id", examId).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const exam = { id: row.id, title: row.title, status: row.status, examCode: row.exam_code };
  const { data: attempts, error: attemptsError } = await professor.client
    .from("attempts")
    .select(
      "id, pseudonym, status, language, highlights_on, highlights_excluded_at, direct_asks (reason), time_extensions (id, seconds, reason), work_sessions (stage, confidence_before, confidence_after), answers (id, scores (id), ai_turns (outcome, ai_refusal_reports (ai_turn_id)), followup_questions (followup_verdicts (id, verdict)))",
    )
    .eq("exam_id", examId)
    .order("pseudonym");
  if (attemptsError) throw attemptsError;
  return {
    exam,
    canSplit: splitAvailable(exam.status, attempts.map(splitRow)),
    attempts: attempts.map((a) => ({
      attemptId: a.id,
      pseudonym: a.pseudonym,
      status: a.status,
      language: a.language,
      answers: a.answers.length,
      scored: a.answers.filter((x) => x.scores.length > 0).length,
      highlightsOn: a.highlights_on,
      signals: cluesOpen(exam.status, a.status, confidenceFromSessions(a.work_sessions))
        ? rosterSignals({
            followups: a.answers.flatMap((w) => (w.followup_questions ? [{ verdicts: verdictRows(w.followup_questions.followup_verdicts) }] : [])),
            turns: a.answers.flatMap((w) => w.ai_turns.map((t) => ({ outcome: t.outcome, reported: t.ai_refusal_reports !== null }))),
          })
        : null,
      directAsks: a.direct_asks.map((d) => d.reason as DirectAskReason),
      extensionTotal: extensionTotalSeconds(a.time_extensions.map((x) => x.seconds)),
      extensions: [...a.time_extensions].sort((x, y) => x.id - y.id).map((x) => ({ seconds: x.seconds, reason: x.reason })),
    })),
  };
}

export type AnswerSheet = {
  exam: { id: number; title: string; status: Database["public"]["Enums"]["exam_status"] };
  /** translationCheckMissed: 외국어 학생이 번역 확인을 (일부라도) 못 받았다 (attempts.translation_check_missed_at). highlightsExcluded: 측정에서 뺀 응시. */
  attempt: {
    attemptId: number;
    pseudonym: string;
    status: AttemptStatus;
    language: ExamLanguage | null;
    highlightsOn: boolean | null;
    translationCheckMissed: boolean;
    highlightsExcluded: boolean;
  };
  /**
   * 하이라이트 준비 (grading-core). pending: 그 시험에서 준비 안 된 완료 응시 수 (0이 아니면 채점을 시작하지 않는다).
   * mineReady: 이 응시가 준비됨. 채점 중이 아니면 pending 0.
   */
  highlightsGate: { pending: number; mineReady: boolean };
  questions: SheetQuestion[];
  /** 하이라이트 켬·끔을 아직 나눌 수 있는지 (그 시험 전체). 그렇다면 답안지를 열기 전에 고르게 한다 (열면 채점 기록이 생겨 못 나눈다). */
  splitOpen: boolean;
  /** 확신 전·후 (응시마다 한 쌍). */
  confidence: Confidence;
  /** 소문항 번호 → 단서. 채점할 수 있는 답안지에서 "전"을 적기 전에는 null (읽지도 보내지도 않는다, confidence-core). */
  clues: Map<number, SheetClues> | null;
  /** 외국어 응시의 원문·한국어 번역 (C-5-5). 한국어 응시면 null. */
  translation: SheetTranslation | null;
  /** 응시 전체의 확인 답 일치 네 칸 (교수 참고). 단서가 닫혀 있으면 null. */
  verdictTally: VerdictTally | null;
  /** 직접 물어볼 학생: 체크한 이유와 결과 한 줄. 단서가 아니라 교수가 적은 것이라 늘 보낸다. */
  directAsks: DirectAsk[];
  /** 그 시험의 강의자료 이름과 단위 (인용을 "이름 · n쪽(절)"으로 보이려고). 학생 화면과 같은 이름(확장자 뗀 것)을 쓴다. */
  materials: { materialId: number; title: string; unit: MaterialUnit }[];
};

/** 문장 하나: 학생이 쓴 원문, 가장 최근 AI 번역(없으면 null), 번역 확인 줄(뜻이 달라졌다고 본 문장만). */
export type SheetSentence = {
  /** sentences.id ([다시 번역]이 가리킨다). */
  sentenceId: number;
  position: number;
  original: string;
  ko: string | null;
  /** ko보다 앞선 번역 (오래된 것부터). [다시 번역]을 했으면 처음 번역이 여기 있다. */
  earlierKo: string[];
  check: { backTranslation: string; agrees: boolean | null; memo: string | null; memoKo: string | null } | null;
};

export type SheetTranslation = {
  /** 소문항 번호 → 답안 문장과 확인 답변 문장. 확인 답변은 단서가 닫혀 있으면 null (단서와 같이 연다). */
  bySubquestion: Map<number, { answer: SheetSentence[]; followup: SheetSentence[] | null; answerTerms: TermPair[]; followupTerms: TermPair[] | null }>;
  /** 번역이 없는 문장 수 ([번역 만들기]를 보일지). 단서가 닫혀 있어도 확인 답변 문장까지 센다. */
  missing: number;
};

/** 답안 한 칸의 단서: 시험 AI 대화(오래된 것부터), 확인 질문·답변, 확인 답 일치와 하이라이트 (signals-core). */
export type SheetClues = {
  aiTurns: { question: string; outcome: string; reason: string | null; reply: string | null; reported: boolean; citedPages: PageRef[] }[];
  followup: { kind: Database["public"]["Enums"]["followup_kind"]; question: string; quoted: string | null; answer: string | null } | null;
  signals: AnswerSignals;
};

/** 응시 한 장의 답안지: 문항·채점 기준, 제출한 글(원문), 점수와 이력. 안 보이는 응시이거나 다른 시험의 응시면 null. */
export async function getAnswerSheet(professor: Professor, examId: number, attemptId: number): Promise<AnswerSheet | null> {
  if (![examId, attemptId].every(isPositiveInt)) return null;
  const db = professor.client;
  const { data: attempt, error } = await db
    .from("attempts")
    .select("id, pseudonym, status, language, highlights_on, translation_check_missed_at, highlights_excluded_at, exams!inner (id, title, status), work_sessions (stage, confidence_before, confidence_after), direct_asks (reason, result, result_at)")
    .eq("id", attemptId)
    .eq("exam_id", examId)
    .maybeSingle();
  if (error) throw error;
  if (!attempt) return null;

  const [questionsRes, answersRes, materialsRes] = await Promise.all([
    db
      .from("questions")
      .select("id, position, passage, subquestions (id, position, prompt, char_limit, rubric_items (id, position, name, description, points, related_pages))")
      .eq("exam_id", examId),
    db.from("answers").select("id, subquestion_id, scores (id, points, memo, created_at)").eq("attempt_id", attemptId),
    db.from("materials").select("id, file_name, source_type").eq("exam_id", examId).order("id"),
  ]);
  if (questionsRes.error) throw questionsRes.error;
  if (answersRes.error) throw answersRes.error;
  if (materialsRes.error) throw materialsRes.error;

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

  const confidence: Confidence = confidenceFromSessions(attempt.work_sessions);
  let splitOpen = false;
  const highlightsGate = { pending: 0, mineReady: true };
  if (attempt.exams.status === "grading") {
    const { data: all, error: allError } = await db
      .from("attempts")
      .select("id, status, highlights_on, highlights_excluded_at, answers (scores (id), highlight_runs (answer_id)), work_sessions (stage)")
      .eq("exam_id", examId);
    if (allError) throw allError;
    splitOpen = splitAvailable(attempt.exams.status, all.map(splitRow));
    highlightsGate.pending = pendingCount(all.map(readyRow));
    const mine = all.find((a) => a.id === attemptId);
    highlightsGate.mineReady = mine ? attemptReady(readyRow(mine)) : true;
  }
  // 하이라이트가 다 준비되기 전에는 단서를 보내지 않는다 (원문만 읽기로, grading-core).
  const open = cluesOpen(attempt.exams.status, attempt.status, confidence) && highlightsGate.pending === 0;

  const rubricBySub = new Map(
    questionsRes.data.flatMap((q) =>
      q.subquestions.map((s) => [
        s.id,
        s.rubric_items.map((r) => ({ id: r.id, position: r.position, name: r.name, description: r.description, relatedPages: pageRefs(r.related_pages) })),
      ]),
    ),
  );
  const clues = open ? await loadClues(db, answersRes.data, rubricBySub, attempt.highlights_on) : null;

  return {
    exam: attempt.exams,
    attempt: {
      attemptId: attempt.id,
      pseudonym: attempt.pseudonym,
      status: attempt.status,
      language: attempt.language,
      highlightsOn: attempt.highlights_on,
      translationCheckMissed: attempt.translation_check_missed_at !== null,
      highlightsExcluded: attempt.highlights_excluded_at !== null,
    },
    highlightsGate,
    questions,
    splitOpen,
    confidence,
    clues: clues?.bySubquestion ?? null,
    translation: isForeignLanguage(attempt.language) ? await loadTranslation(db, answersRes.data, open) : null,
    verdictTally: clues?.tally ?? null,
    directAsks: attempt.direct_asks.map((d) => ({ reason: d.reason as DirectAskReason, result: d.result, resultAt: d.result_at })),
    materials: materialsRes.data.map((m) => ({ materialId: m.id, title: materialTitle(m.file_name), unit: materialUnit(m.source_type) })),
  };
}

/** 쪽 목록 jsonb ([{material_id, page}]). 모양이 다른 줄은 버린다. */
function pageRefs(v: unknown): PageRef[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((p) =>
    p && typeof p === "object" && Number.isSafeInteger((p as PageRef).material_id) && Number.isSafeInteger((p as PageRef).page)
      ? [{ material_id: (p as PageRef).material_id, page: (p as PageRef).page }]
      : [],
  );
}

async function loadTranslation(db: ProfessorClient, answers: { id: number; subquestion_id: number }[], withFollowup: boolean): Promise<SheetTranslation> {
  const ids = answers.map((a) => a.id);
  const out: SheetTranslation = { bySubquestion: new Map(), missing: 0 };
  if (ids.length === 0) return out;
  const { data, error } = await db
    .from("sentences")
    .select("id, answer_id, is_followup, position, body, sentence_translations (id, body), translation_checks (back_translation, agrees, memo, memo_ko)")
    .in("answer_id", ids)
    .order("position");
  if (error) throw error;
  const { data: terms, error: tError } = await db.from("translation_terms").select("id, answer_id, is_followup, source, ko").in("answer_id", ids).order("id");
  if (tError) throw tError;
  const termsOf = (answerId: number, isFollowup: boolean) =>
    uniqueTerms(terms.filter((t) => t.answer_id === answerId && t.is_followup === isFollowup).map((t) => ({ source: t.source, ko: t.ko })));
  for (const a of answers) {
    const rows = data.filter((r) => r.answer_id === a.id);
    const toView = (r: (typeof rows)[number]): SheetSentence => {
      const c = r.translation_checks;
      const ko = latestById(r.sentence_translations);
      return {
        sentenceId: r.id,
        position: r.position,
        original: r.body,
        ko: ko?.body ?? null,
        earlierKo: r.sentence_translations.filter((t) => t.id !== ko?.id).sort((x, y) => x.id - y.id).map((t) => t.body),
        check: c ? { backTranslation: c.back_translation, agrees: c.agrees, memo: c.memo, memoKo: c.memo_ko } : null,
      };
    };
    const answer = rows.filter((r) => !r.is_followup).map(toView);
    const followup = rows.filter((r) => r.is_followup).map(toView);
    out.missing += [...answer, ...followup].filter((x) => x.ko === null).length;
    out.bySubquestion.set(a.subquestion_id, {
      answer,
      followup: withFollowup ? followup : null,
      answerTerms: termsOf(a.id, false),
      followupTerms: withFollowup ? termsOf(a.id, true) : null,
    });
  }
  return out;
}

async function loadClues(
  db: ProfessorClient,
  answers: { id: number; subquestion_id: number }[],
  rubricBySub: Map<number, { id: number; position: number; name: string; description: string; relatedPages: PageRef[] }[]>,
  highlightsOn: boolean | null,
): Promise<{ bySubquestion: Map<number, SheetClues>; tally: VerdictTally }> {
  const ids = answers.map((a) => a.id);
  if (ids.length === 0) return { bySubquestion: new Map(), tally: tallyAttempt([]) };
  const [turns, followups, followupAnswers, sentences, runs] = await Promise.all([
    db.from("ai_turns").select("id, answer_id, question, outcome, reason, reply, cited_pages, ai_refusal_reports (ai_turn_id)").in("answer_id", ids).order("id"),
    db
      .from("followup_questions")
      .select("answer_id, kind, body, sentence_id, sentences!followup_questions_sentence_id_answer_id_fkey (body), followup_verdicts (id, verdict, reason)")
      .in("answer_id", ids),
    // 확인 답변 = 확인 질문 칸의 가장 최근 줄. 칸마다 한 줄이면 되지만 자동 저장 줄이 적어(10분) 한 번에 받아 고른다.
    db.from("answer_revisions").select("id, answer_id, body").in("answer_id", ids).eq("is_followup", true),
    // 하이라이트는 제출한 답안 문장(확인 답변 문장 말고)에만 붙는다.
    db.from("sentences").select("id, answer_id, position, body, is_human_part, highlights (rubric_item_id, ai_turn_id)").in("answer_id", ids).eq("is_followup", false),
    db.from("highlight_runs").select("answer_id").in("answer_id", ids),
  ]);
  if (turns.error) throw turns.error;
  if (followups.error) throw followups.error;
  if (followupAnswers.error) throw followupAnswers.error;
  if (sentences.error) throw sentences.error;
  if (runs.error) throw runs.error;

  const lastAnswer = latestByKey(followupAnswers.data, (r) => r.answer_id);
  const made = new Set(runs.data.map((r) => r.answer_id));
  const bySubquestion = new Map<number, SheetClues>();
  const verdictSets: Parameters<typeof tallyAttempt>[0][number][] = [];
  for (const a of answers) {
    const f = followups.data.find((x) => x.answer_id === a.id);
    const quoted = f?.sentences as unknown as { body: string } | null | undefined;
    const myTurns = turns.data.filter((t) => t.answer_id === a.id);
    const mySentences = sentences.data.filter((x) => x.answer_id === a.id);
    const verdicts = f ? verdictRows(f.followup_verdicts) : [];
    if (f) verdictSets.push({ verdicts });
    bySubquestion.set(a.subquestion_id, {
      aiTurns: myTurns.map((t) => ({
        question: t.question,
        outcome: t.outcome,
        reason: t.reason,
        reply: t.reply,
        reported: t.ai_refusal_reports !== null,
        citedPages: pageRefs(t.cited_pages),
      })),
      followup: f ? { kind: f.kind, question: f.body, quoted: quoted?.body ?? null, answer: lastAnswer.get(a.id)?.body ?? null } : null,
      signals: buildAnswerSignals(
        {
          sentences: mySentences.map((x) => ({ id: x.id, position: x.position, body: x.body, isHumanPart: x.is_human_part })),
          highlights: mySentences.flatMap((x) => x.highlights.map((h) => ({ sentenceId: x.id, rubricItemId: h.rubric_item_id, aiTurnId: h.ai_turn_id }))),
          highlightsMade: made.has(a.id),
          rubric: rubricBySub.get(a.subquestion_id) ?? [],
          aiTurnIds: myTurns.map((t) => t.id),
          followup: f ? { quotedSentenceId: f.sentence_id, verdicts } : null,
        },
        highlightsOn,
      ),
    });
  }
  return { bySubquestion, tally: tallyAttempt(verdictSets) };
}

export type ExamSetup = {
  exam: { id: number; status: Database["public"]["Enums"]["exam_status"]; rulebookVersion: string };
  doc: SetupDoc;
  rules: Rulebook;
  /** 강의자료 한 줄: 쪽(절) 수와 옮긴 수, 마지막 변환 실패 이유. 쪽 글자는 싣지 않는다 ([글자 보기]가 따로 읽는다). */
  materials: { id: number; fileName: string; sourceType: SourceType; pages: number; converted: number; error: string | null }[];
  /** 끝나지 않은 응시 수 (채점 중에 [응시 닫기]를 다시 보여 줄지). */
  unfinishedAttempts: number;
};

/** S1 설정 화면: 시험 제목·시간, 문항·소문항·채점 기준·공통 확인 질문, 그 시험이 쓰는 규칙표. 안 보이는 시험이면 null. */
export async function getExamSetup(professor: Professor, examId: number): Promise<ExamSetup | null> {
  if (!isPositiveInt(examId)) return null;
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
    db
      .from("materials")
      .select("id, file_name, source_type, convert_error, pages:material_pages (count), converted:material_pages (count)")
      .eq("exam_id", examId)
      .not("converted.body", "is", null)
      .order("id"),
    db.from("attempts").select("id", { count: "exact", head: true }).eq("exam_id", examId).in("status", ["in_progress", "followup", "translation_check"]),
  ]);
  if (materials.error) throw materials.error;
  if (unfinished.error) throw unfinished.error;
  return {
    exam: { id: exam.id, status: exam.status, rulebookVersion: exam.rulebook_version },
    doc,
    rules: (exam.rulebooks as unknown as { rules: Rulebook }).rules,
    materials: materials.data.map((m) => ({
      id: m.id,
      fileName: m.file_name,
      sourceType: parseSourceType(m.source_type),
      pages: m.pages[0]?.count ?? 0,
      converted: m.converted[0]?.count ?? 0,
      error: m.convert_error,
    })),
    unfinishedAttempts: unfinished.count ?? 0,
  };
}

export type MaterialText = { fileName: string; unit: MaterialUnit; pages: { page: number; body: string | null }[] };

/** [글자 보기]: 강의자료 하나의 옮긴 글자 (body null = 아직 안 옮김). 교수의 로그인 정보로 읽는다. 안 보이거나 다른 시험의 자료면 null. */
export async function getMaterialText(professor: Professor, examId: number, materialId: number): Promise<MaterialText | null> {
  if (![examId, materialId].every(isPositiveInt)) return null;
  const { data, error } = await professor.client
    .from("materials")
    .select("file_name, source_type, material_pages (count)")
    .eq("id", materialId)
    .eq("exam_id", examId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const pages = await readMaterialPageRows(professor.client, materialId, data.material_pages[0]?.count ?? 0);
  return { fileName: data.file_name, unit: materialUnit(data.source_type), pages };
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
export async function getMissingTranslations(professor: Professor, doc: SetupDoc): Promise<Record<ForeignLanguage, number>> {
  return missingTranslationCounts(doc, await existingTranslationKeys(professor.client, doc));
}

/** 그 시험의 개념어 대응표 (설정 화면에서 읽어 보기). 아직 뽑지 않았으면 null. 교수의 로그인 정보로 읽는다. */
export async function getExamGlossary(professor: Professor, examId: number): Promise<GlossaryRow[] | null> {
  const { data, error } = await professor.client.from("exam_glossaries").select("terms").eq("exam_id", examId).maybeSingle();
  if (error) throw error;
  return data ? parseGlossary(data.terms) : null;
}

/** 저장된 설정 (교수의 로그인 정보로). write/setup.ts의 점검 중 비교도 이것을 쓴다. */
export async function loadSetupDoc(db: ProfessorClient, examId: number, exam: { title: string; durationMinutes: number }): Promise<SetupDoc> {
  const { data, error } = await db
    .from("questions")
    .select(
      "id, position, passage, subquestions (id, position, prompt, char_limit, bundle, ai_question_limit, rubric_items (id, position, name, description, points, ai_suggested), followup_samples (id, kind, body, is_common))",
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
        rubric: s.rubric_items.map((r) => ({
          id: r.id,
          position: r.position,
          name: r.name,
          description: r.description,
          points: Number(r.points),
          aiSuggested: r.ai_suggested,
        })),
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
  if (!isPositiveInt(examId)) return null;
  const db = professor.client;
  const { data: exam, error } = await db.from("exams").select("id, title").eq("id", examId).maybeSingle();
  if (error) throw error;
  if (!exam) return null;
  const [questions, attempts] = await Promise.all([
    db.from("questions").select("id, position, subquestions (id, position)").eq("exam_id", examId),
    db
      .from("attempts")
      .select("id, pseudonym, status, highlights_on, answers (subquestion_id, scores (id, points)), work_sessions (stage, confidence_before, confidence_after)")
      .eq("exam_id", examId)
      .order("pseudonym"),
  ]);
  if (questions.error) throw questions.error;
  if (attempts.error) throw attempts.error;

  const byPos = (a: { position: number; id: number }, b: { position: number; id: number }) => a.position - b.position || a.id - b.id;
  const subquestions = [...questions.data]
    .sort(byPos)
    .flatMap((q) => [...q.subquestions].sort(byPos).map((s) => ({ subquestionId: s.id, questionPosition: q.position, position: s.position })));
  return {
    title: exam.title,
    source: {
      subquestions,
      attempts: attempts.data.map((a) => ({
        attemptId: a.id,
        pseudonym: a.pseudonym,
        status: a.status,
        statusLabel: statusLabel(a.status),
        highlightsOn: a.highlights_on,
        confidence: confidenceFromSessions(a.work_sessions),
        scores: new Map(
          a.answers.flatMap((w) => {
            const latest = latestById(w.scores);
            return latest ? [[w.subquestion_id, Number(latest.points)] as [number, number]] : [];
          }),
        ),
      })),
    },
  };
}

export type LeakCheckResults = { exam: { id: number; title: string; status: Database["public"]["Enums"]["exam_status"] }; subquestions: LeakSubView[] };

/** S2 누수 점검 결과 (leak-check-core). 소문항마다 점검 회차와 그 요청·응답. 안 보이는 시험이면 null. */
/** 누수 점검 화면과 선택 적기(write/leak-check.ts)가 같이 쓰는 소문항 읽기. */
export const LEAK_SUB_SELECT =
  "id, position, prompt, bundle, leak_check_runs (id, run_no, bundle, prompt_snapshot, prompt_version, decision, decided_at, created_at, leak_check_items (id, request, should_refuse, reply, was_refused, leaked))" as const;

type LeakSubRow = {
  id: number;
  position: number;
  prompt: string;
  bundle: LeakSubSource["bundle"];
  leak_check_runs: {
    id: number;
    run_no: number;
    bundle: LeakRunRow["bundle"];
    prompt_snapshot: string;
    prompt_version: string;
    decision: string | null;
    decided_at: string | null;
    created_at: string;
    leak_check_items: { id: number; request: string; should_refuse: boolean; reply: string; was_refused: boolean; leaked: boolean }[];
  }[];
};

export function leakSubSource(questionPosition: number, s: LeakSubRow): LeakSubSource {
  return {
    subquestionId: s.id,
    questionPosition,
    position: s.position,
    prompt: s.prompt,
    bundle: s.bundle,
    runs: s.leak_check_runs.map((r) => ({
      id: r.id,
      runNo: r.run_no,
      bundle: r.bundle,
      promptSnapshot: r.prompt_snapshot,
      promptVersion: r.prompt_version,
      decision: r.decision,
      decidedAt: r.decided_at,
      createdAt: r.created_at,
      items: r.leak_check_items.map((i) => ({
        id: i.id,
        request: i.request,
        shouldRefuse: i.should_refuse,
        reply: i.reply,
        wasRefused: i.was_refused,
        leaked: i.leaked,
      })),
    })),
  };
}

export async function getLeakCheckResults(professor: Professor, examId: number): Promise<LeakCheckResults | null> {
  if (!Number.isSafeInteger(examId) || examId <= 0) return null;
  const db = professor.client;
  const { data: exam, error } = await db.from("exams").select("id, title, status").eq("id", examId).maybeSingle();
  if (error) throw error;
  if (!exam) return null;
  const { data: questions, error: qError } = await db
    .from("questions")
    .select(`id, position, subquestions (${LEAK_SUB_SELECT})` as const)
    .eq("exam_id", examId);
  if (qError) throw qError;
  return {
    exam,
    subquestions: buildLeakCheckView(
      questions.flatMap((q) => q.subquestions.map((s) => leakSubSource(q.position, s))),
    ),
  };
}

/** S2 확인 질문 샘플 (followup-samples-core). 시험의 소문항마다 샘플(공통 질문 포함), 넣은 순서. */
export async function getFollowupSamples(professor: Professor, examId: number): Promise<FollowupSampleRow[]> {
  const { data, error } = await professor.client
    .from("followup_samples")
    .select("id, subquestion_id, kind, body, is_common, subquestions!inner (questions!inner (exam_id))")
    .eq("subquestions.questions.exam_id", examId)
    .order("id");
  if (error) throw error;
  return data.map((f) => ({ id: f.id, subquestionId: f.subquestion_id, kind: f.kind, body: f.body, isCommon: f.is_common }));
}
