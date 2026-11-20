import "server-only";

import { createAdminClient } from "../supabase/admin";
import type { Database } from "../supabase/database.types";
import { saveScoreCore, startGradingCore, type GradingRepo } from "./grading-core";
import {
  classifySetupError,
  DEFAULT_DURATION_MINUTES,
  parseExamBasics,
  saveSetupCore,
  toSetupPayload,
  type SetupRepo,
  type SetupSaveResult,
} from "./setup-core";
import { sumPoints } from "./sheet-core";
import { loadSetupDoc, requireProfessor, type Professor } from "./read";

// 교수 쓰기 (서버 열쇠를 쓰는 두 곳 중 하나, 서버 규칙 5).
// 순서는 늘 같다 (서버 규칙 4): requireProfessor() → 대상 줄이 교수의 로그인 정보로 보이는지 확인 → 보이면 서버 열쇠로 쓴다.
// 보이지 않으면 'not_found'로 돌려준다 (다른 교수의 시험인지 없는 줄인지 구분해 알려 주지 않는다).
// 상태는 change_exam_status·change_attempt_status로만 바꾼다 (서버 규칙 8).
// 화면을 만들 때 그 화면의 쓰기를 여기에 더한다. 아래는 먼저 정해 둔 입출력이다.

type ExamStatus = Database["public"]["Enums"]["exam_status"];

export type ProfessorWriteResult = { ok: true } | { ok: false; reason: "not_found" | "conflict" | "invalid" };

/** 시험 상태 바꾸기. 지금 상태가 from일 때만 바뀐다 (두 번 누르면 두 번째는 'conflict'). */
export async function changeExamStatus(input: { examId: number; from: ExamStatus; to: ExamStatus }): Promise<ProfessorWriteResult> {
  void input;
  throw new Error("not implemented: changeExamStatus (구현순서 C-2)");
}

/** 응시 코드 발급: 서버가 난수 코드(10자 이상)와 가명을 만들고 실명 대응표에 학번을 적는다. 같은 학번은 한 번만 (서버 규칙 7). */
export async function issueAccessCodes(input: {
  examId: number;
  students: { studentNo: string; name?: string }[];
}): Promise<{ ok: true; issued: { pseudonym: string; accessCode: string }[] } | { ok: false; reason: "not_found" | "duplicate_student" }> {
  void input;
  throw new Error("not implemented: issueAccessCodes (구현순서 C-2)");
}

/** 학생별 시간 연장 (잘못 넣었으면 음수로 바로잡는다, 사유 필수). */
export async function addTimeExtension(input: { attemptId: number; seconds: number; reason: string }): Promise<ProfessorWriteResult> {
  void input;
  throw new Error("not implemented: addTimeExtension (구현순서 B-8)");
}

/** 점수 넣기 (넣을 때마다 한 줄, 가장 최근 줄이 지금 점수). workSessionId를 주면 그 응시의 점수가 다 찼을 때 채점 시간을 끝낸다. */
export async function saveScore(input: { answerId: number; points: number; memo: string; workSessionId?: number }): Promise<ProfessorWriteResult> {
  return saveScoreCore(input, gradingRepo(await requireProfessor()));
}

/** 답안지를 열었을 때 채점 시간 시작 (FRD 9절 "시간 기록"). 채점할 수 없는 응시면 열지 않는다. */
export async function startGrading(input: { attemptId: number }): Promise<{ ok: true; workSessionId: number } | ProfessorWriteResultError> {
  return startGradingCore(input, gradingRepo(await requireProfessor()));
}

type ProfessorWriteResultError = Extract<ProfessorWriteResult, { ok: false }>;

/** 확인(find·all)은 교수의 로그인 정보로, 쓰기(insert·end)는 서버 열쇠로 (서버 규칙 4). */
function gradingRepo(professor: Professor): GradingRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAnswer(answerId) {
      const { data, error } = await db
        .from("answers")
        .select("id, attempt_id, attempts!inner (status, exams!inner (status)), subquestions!inner (rubric_items (points))")
        .eq("id", answerId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        answerId: data.id,
        attemptId: data.attempt_id,
        examStatus: data.attempts.exams.status,
        attemptStatus: data.attempts.status,
        maxPoints: sumPoints(data.subquestions.rubric_items.map((r) => Number(r.points))),
      };
    },
    async insertScore(row) {
      const { error } = await admin.from("scores").insert({ answer_id: row.answerId, points: row.points, memo: row.memo });
      if (error) throw error;
    },
    async allScored(attemptId) {
      const { data, error } = await db.from("answers").select("id, scores (id)").eq("attempt_id", attemptId);
      if (error) throw error;
      return data.length > 0 && data.every((a) => a.scores.length > 0);
    },
    async findSession(sessionId) {
      const { data, error } = await db
        .from("work_sessions")
        .select("attempt_id, ended_at")
        .eq("id", sessionId)
        .eq("stage", "grading")
        .maybeSingle();
      if (error) throw error;
      if (!data || data.attempt_id === null) return null;
      return { attemptId: data.attempt_id, ended: data.ended_at !== null };
    },
    async endSession(sessionId) {
      // 한 번 적으면 고정(DB). 시작 시각은 DB 시각이라, 서버 시계가 조금 늦어도 끝이 시작보다 앞서지 않게 지금 시각과 시작 시각 중 늦은 쪽.
      const { data, error: readError } = await admin.from("work_sessions").select("started_at").eq("id", sessionId).single();
      if (readError) throw readError;
      const ended = new Date(Math.max(Date.now(), new Date(data.started_at).getTime())).toISOString();
      const { error } = await admin.from("work_sessions").update({ ended_at: ended }).eq("id", sessionId).is("ended_at", null);
      if (error) throw error;
    },
    async findAttempt(attemptId) {
      const { data, error } = await db.from("attempts").select("status, exams!inner (status)").eq("id", attemptId).maybeSingle();
      if (error) throw error;
      return data ? { examStatus: data.exams.status, attemptStatus: data.status } : null;
    },
    async insertSession(attemptId) {
      const { data, error } = await admin.from("work_sessions").insert({ attempt_id: attemptId, stage: "grading" }).select("id").single();
      if (error) throw error;
      return data.id;
    },
  };
}

/**
 * 새 시험 만들기 (작성 중). 규칙표는 가장 최근 버전을 쓴다. 시험은 지울 수 없으므로(데이터구조 "지울 수 없는 것들")
 * 화면은 제목을 먼저 받고 만든다. 시험 시간은 기본 60분, 설정 화면에서 고친다.
 */
export async function createExam(input: { title: unknown; durationMinutes?: unknown }): Promise<{ ok: true; examId: number } | { ok: false; reason: "invalid" }> {
  const basics = parseExamBasics({ title: input?.title, durationMinutes: input?.durationMinutes ?? DEFAULT_DURATION_MINUTES });
  if (!basics) return { ok: false, reason: "invalid" };
  const professor = await requireProfessor();
  // 규칙표는 로그인한 교수 모두 읽을 수 있다 (rulebooks_select_all). 가장 최근 버전.
  const { data: rulebook, error: rbError } = await professor.client
    .from("rulebooks")
    .select("version")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  if (rbError) throw rbError;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("exams")
    .insert({ professor_id: professor.professorId, title: basics.title, duration_minutes: basics.durationMinutes, rulebook_version: rulebook.version })
    .select("id")
    .single();
  if (error) throw error;
  return { ok: true, examId: data.id };
}

/** S1 저장 (문항·소문항·채점 기준·묶음·공통 확인 질문·시험 제목과 시간). 작성 중이면 전부, 점검 중이면 묶음만. */
export async function saveExamSetup(input: { examId: unknown; doc: unknown }): Promise<SetupSaveResult> {
  return saveSetupCore(input, setupRepo(await requireProfessor()));
}

/** 확인(findExam·loadDoc)은 교수의 로그인 정보로, 쓰기(save)는 서버 열쇠로 (서버 규칙 4). */
function setupRepo(professor: Professor): SetupRepo {
  const db = professor.client;
  return {
    async findExam(examId) {
      const { data, error } = await db.from("exams").select("status").eq("id", examId).maybeSingle();
      if (error) throw error;
      return data;
    },
    async loadDoc(examId) {
      const { data, error } = await db.from("exams").select("title, duration_minutes").eq("id", examId).single();
      if (error) throw error;
      return loadSetupDoc(db, examId, { title: data.title, durationMinutes: data.duration_minutes });
    },
    async save(examId, doc, bundlesOnly) {
      const { error } = await createAdminClient().rpc("save_exam_setup", {
        p_exam_id: examId,
        p_title: doc.title,
        p_duration_minutes: doc.durationMinutes,
        p_questions: toSetupPayload(doc),
        p_bundles_only: bundlesOnly,
      });
      if (!error) return { ok: true };
      const reason = classifySetupError(error.message);
      if (reason) return { ok: false, reason };
      throw error;
    },
  };
}
