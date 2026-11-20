import "server-only";

import { randomInt, randomUUID } from "node:crypto";


import { createClaudeCall } from "../ai/server";
import { runAttemptTranslation } from "../attempt-translation";
import { createAttemptTranslationRepo } from "../attempt-translation-repo";
import { splitRubric as splitRubricText } from "../exam-ai/rubric-split";
import { CURRENT_RUBRIC_SPLIT_PROMPT } from "../exam-ai/rubric-split-prompt";
import { extractGlossary, translateContent, translateSentences } from "../exam-ai/translate";
import { ANSWER_TRANSLATION_PROMPT, CONTENT_TRANSLATION_PROMPT, GLOSSARY_PROMPT } from "../exam-ai/translate-prompt";
import { examGlossary } from "../attempt-translation-repo";
import { loadMaterialDocs } from "../materials-repo";
import { CONVERT_LEASE_SECONDS, GLOSSARY_TIMEOUT_MS } from "../rules";
import { TRANSCRIBE_BATCH_PAGES, transcribeBatch } from "../exam-ai/transcribe";
import { createSubmitRepo } from "../student/exam-repo";
import { splitIntoSentences } from "../student/submit-core";
import { createAdminClient } from "../supabase/admin";
import { parseExamCode } from "../exam-code";
import { confidenceRow, recordConfidenceCore, type ConfidenceRepo, type ConfidenceResult } from "./confidence-core";
import { markDirectAskCore, writeDirectAskResultCore, type DirectAskRepo, type DirectAskResult } from "./direct-ask-core";
import { addTimeExtensionsCore, type ExtensionRepo, type ExtensionResult } from "./extension-core";
import { decideLeakRunCore, type LeakDecideRepo, type LeakDecideResult } from "./leak-check-core";
import { readyRow, saveScoreCore, startGradingCore, type GradingRepo, type GradingWriteResult } from "./grading-core";
import {
  assignHighlightsCore,
  excludeHighlightsCore,
  splitRow,
  type AssignResult,
  type ExcludeRepo,
  type ExcludeResult,
  type HighlightsRepo,
} from "./highlights-core";
import { splitRubricCore, type RubricSplitResult } from "./rubric-split-core";
import {
  classifySetupError,
  DEFAULT_DURATION_MINUTES,
  examCodeEditable,
  parseNewExam,
  saveSetupCore,
  toSetupPayload,
  type Rulebook,
  type SetupRepo,
  type SetupSaveResult,
} from "./setup-core";
import {
  convertMaterialCore,
  deleteMaterialCore,
  MaterialLockedError,
  MATERIALS_BUCKET,
  parseSourceType,
  prepareUploadCore,
  registerMaterialCore,
  type ConvertRepo,
  type ConvertResult,
  type MaterialKind,
  type MaterialsRepo,
  type PrepareResult,
  type RegisterResult,
} from "./materials-core";
import { countPdfPages, openPdf } from "./pdf-pages";
import { sumPoints } from "./sheet-core";
import {
  retranslateSentenceCore,
  translateSheetCore,
  type RetranslateResult,
  type SheetTranslationRepo,
  type SheetTranslationResult,
} from "./sheet-translation-core";
import { changeExamStatusCore, finishAttemptOnClose, UNFINISHED, type StatusRepo, type StatusResult } from "./status-core";
import { existingTranslationKeys, getExamSetup, LEAK_SUB_SELECT, leakSubSource, loadSetupDoc, requireProfessor, type Professor } from "./read";
import { missingTranslationCounts, translateExamContentCore, type ContentRepo, type TranslateContentResult } from "./translation-core";
import { isPositiveInt } from "../ids";
import { makeExampleAnswers } from "../exam-ai/example-answer";
import { CURRENT_EXAMPLE_ANSWER_PROMPT } from "../exam-ai/example-answer-prompt";
import { generateFollowupQuestion } from "../exam-ai/followup";
import { CURRENT_FOLLOWUP_PROMPT } from "../exam-ai/followup-prompt";
import {
  makeFollowupSamplesCore,
  setFollowupCommonCore,
  type CommonRepo,
  type CommonResult,
  type MakeSamplesResult,
  type SampleSubContext,
  type SamplesRepo,
} from "./followup-samples-core";

// 교수 쓰기 (서버 열쇠를 쓰는 두 곳 중 하나, 서버 규칙 5).
// 순서는 늘 같다 (서버 규칙 4): requireProfessor() → 대상 줄이 교수의 로그인 정보로 보이는지 확인 → 보이면 서버 열쇠로 쓴다.
// 보이지 않으면 'not_found'로 돌려준다 (다른 교수의 시험인지 없는 줄인지 구분해 알려 주지 않는다).
// 상태는 change_exam_status·change_attempt_status로만 바꾼다 (서버 규칙 8).
// 화면을 만들 때 그 화면의 쓰기를 여기에 더한다. 아래는 먼저 정해 둔 입출력이다.

export type ProfessorWriteResult = { ok: true } | { ok: false; reason: "not_found" | "conflict" | "invalid" };

/** 시험 상태 버튼 (status-core). 넘어가기 전에 갖출 것을 다시 세고, [응시 닫기]는 끝나지 않은 응시를 끝까지 넘긴다. */
export async function changeExamStatus(input: { examId: unknown; action: unknown; setupSessionId?: unknown }): Promise<StatusResult> {
  return changeExamStatusCore(input, statusRepo(await requireProfessor()));
}

/**
 * 문항 번역 만들기 (translation-core): 준비 완료에서 개념어 대응표(없으면 먼저 한 번)와 제시문·질문·범위 안내·공통 확인 질문의 영어·중국어.
 * 다 있으면 [응시 열기]가 된다. 이미 있는 번역·대응표는 덮어쓰지 않고 빠진 것만 넣는다.
 * 대응표 뽑기만 긴 시간 제한(GLOSSARY_TIMEOUT_MS)으로 부른다. 화면의 서버 액션 한도는 setup/page.tsx maxDuration.
 */
export async function translateExamContent(input: { examId: unknown }): Promise<TranslateContentResult> {
  const professor = await requireProfessor();
  const call = createClaudeCall(createAdminClient());
  return translateExamContentCore(input, contentRepo(professor), {
    prompt: CONTENT_TRANSLATION_PROMPT,
    translate: (inp, scope) => translateContent(inp, scope, { call }),
    glossaryPrompt: GLOSSARY_PROMPT,
    extract: (inp, scope) => extractGlossary(inp, scope, { call: (req) => call({ ...req, timeoutMs: GLOSSARY_TIMEOUT_MS }) }),
  });
}

/** 답안지의 [번역 만들기] (sheet-translation-core). 끝난 외국어 응시에서 번역이 빠진 문장만 옮긴다. 번역 확인은 하지 않는다. */
export async function translateAttempt(input: { examId: unknown; attemptId: unknown }): Promise<SheetTranslationResult> {
  const professor = await requireProfessor();
  return translateSheetCore(input, sheetTranslationRepo(professor), (attemptId) => runAttemptTranslation(createAdminClient(), attemptId, { check: false }));
}

/** 답안지의 [다시 번역] (sheet-translation-core): 끝난 외국어 응시의 문장 하나를 다른 방식으로 한 번 더 옮겨 번역을 한 줄 더 쌓는다. */
export async function retranslateSentence(input: { examId: unknown; attemptId: unknown; sentenceId: unknown }): Promise<RetranslateResult> {
  const professor = await requireProfessor();
  const admin = createAdminClient();
  const call = createClaudeCall(admin);
  const attemptRepo = createAttemptTranslationRepo(admin);
  return retranslateSentenceCore(
    input,
    {
      ...sheetTranslationRepo(professor),
      load: attemptRepo.load,
      insertTranslations: attemptRepo.insertTranslations,
      async translationsOf(sentenceId) {
        const { data, error } = await admin.from("sentence_translations").select("body").eq("sentence_id", sentenceId).order("id");
        if (error) throw error;
        return data.map((r) => r.body);
      },
    },
    { prompt: ANSWER_TRANSLATION_PROMPT, translate: (inp, scope) => translateSentences(inp, scope, { call }) },
  );
}

/** 응시가 보이는지는 교수의 로그인 정보로 (RLS가 자기 시험의 응시만 보여 준다). 번역 쓰기는 서버 열쇠로. */
function sheetTranslationRepo(professor: Professor): SheetTranslationRepo {
  return {
    async findAttemptStatus(examId, attemptId) {
      const { data, error } = await professor.client.from("attempts").select("status").eq("id", attemptId).eq("exam_id", examId).maybeSingle();
      if (error) throw error;
      return data?.status ?? null;
    },
  };
}

function contentRepo(professor: Professor): ContentRepo {
  const docs = new Map<number, Awaited<ReturnType<typeof getExamSetup>>>();
  return {
    async findExam(examId) {
      const setup = await getExamSetup(professor, examId);
      docs.set(examId, setup);
      return setup ? { status: setup.exam.status, doc: setup.doc, rules: setup.rules } : null;
    },
    async existing(examId) {
      const setup = docs.get(examId) ?? (await getExamSetup(professor, examId));
      return setup ? existingTranslationKeys(professor.client, setup.doc) : new Set();
    },
    async insert(rows) {
      if (rows.length === 0) return;
      // 같은 자리에 그사이 다른 요청이 넣었으면 건너뛴다 (덮어쓰지 않는다). 응시가 열린 뒤면 DB가 막는다(content_translations_lock).
      const { error } = await createAdminClient()
        .from("content_translations")
        .upsert(
          rows.map((r) => ({
            part: r.part,
            language: r.language,
            question_id: r.questionId,
            subquestion_id: r.subquestionId,
            followup_sample_id: r.followupSampleId,
            body: r.body,
          })),
          { onConflict: "question_id,subquestion_id,followup_sample_id,part,language", ignoreDuplicates: true },
        );
      if (error) throw error;
    },
    // 대응표는 서버가 읽고 쓴다 (교수의 로그인 정보로 시험이 보이는 것은 findExam에서 확인했다).
    glossary: (examId) => examGlossary(createAdminClient(), examId),
    materials: (examId) => loadMaterialDocs(createAdminClient(), examId),
    async saveGlossary(examId, promptVersion, terms) {
      // 응시가 열린 뒤면 DB가 막는다 (exam_glossaries_lock).
      const { error } = await createAdminClient()
        .from("exam_glossaries")
        .upsert({ exam_id: examId, prompt_version: promptVersion, terms }, { onConflict: "exam_id", ignoreDuplicates: true });
      if (error) throw error;
    },
  };
}

/** 근거 자료 ① 올릴 자리와 한 번 쓰는 서명. */
export async function prepareMaterialUpload(input: { examId: unknown; fileName: unknown; size: unknown }): Promise<PrepareResult> {
  return prepareUploadCore(input, materialsRepo(await requireProfessor()), randomUUID);
}

/** 근거 자료 ③ 올린 파일 확인하고 줄 넣기. */
export async function registerMaterial(input: { examId: unknown; path: unknown; fileName: unknown; kind: unknown }): Promise<RegisterResult> {
  return registerMaterialCore(input, materialsRepo(await requireProfessor()), countPdfPages);
}

export async function deleteMaterial(input: { examId: unknown; materialId: unknown }) {
  return deleteMaterialCore(input, materialsRepo(await requireProfessor()));
}

/** change_exam_status가 글자 없는 자료 때문에 막을 때 예외 글에 넣는 낱말 (마이그레이션 material_text). */
const MATERIALS_NOT_CONVERTED = "materials_not_converted";
/** 준비 완료 뒤 시험 내용을 쓰려 하면 잠금 트리거(lock_exam_content)가 내는 예외 글. */
const EXAM_CONTENT_LOCKED = "exam content is locked";

/**
 * 강의자료 PDF 변환 한 바퀴 (convert 경로가 부른다). 자료가 교수의 로그인 정보로 보이는지 먼저 보고, 쓰기는 서버 열쇠로 한다.
 * 그사이 시험이 준비 완료로 넘어가 잠금 트리거가 막으면 core가 locked로 돌려준다 (dbError가 MaterialLockedError로 바꾼다).
 */
export async function convertMaterial(input: { examId: unknown; materialId: unknown }): Promise<ConvertResult> {
  const professor = await requireProfessor();
  const call = createClaudeCall(createAdminClient());
  const examId = typeof input?.examId === "number" ? input.examId : 0;
  return convertMaterialCore(input, {
    repo: convertRepo(professor),
    openPdf,
    transcribe: (batch, timeoutMs) => transcribeBatch(batch, { examId }, { call, timeoutMs }),
    batchPages: TRANSCRIBE_BATCH_PAGES,
    now: () => Date.now(),
  });
}

/** DB 예외를 Error로 (PostgrestError는 Error가 아니라 message만 있다). 잠금 트리거의 예외는 MaterialLockedError로. */
function dbError(error: { message: string }): Error {
  return error.message.includes(EXAM_CONTENT_LOCKED) ? new MaterialLockedError(error.message) : new Error(error.message);
}

function convertRepo(professor: Professor): ConvertRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findMaterial(examId, materialId) {
      const { data, error } = await db
        .from("materials")
        .select("source_type, file_name, storage_path, converted_by, convert_error, exams!inner (status)")
        .eq("id", materialId)
        .eq("exam_id", examId)
        .maybeSingle();
      if (error) throw dbError(error);
      if (!data) return null;
      return {
        examStatus: data.exams.status,
        sourceType: parseSourceType(data.source_type),
        fileName: data.file_name,
        path: data.storage_path,
        convertedBy: data.converted_by,
        convertError: data.convert_error,
      };
    },
    async acquireLease(materialId) {
      const now = new Date();
      const until = new Date(now.getTime() + CONVERT_LEASE_SECONDS * 1000).toISOString();
      const { data, error } = await admin
        .from("materials")
        .update({ convert_lease_until: until })
        .eq("id", materialId)
        .or(`convert_lease_until.is.null,convert_lease_until.lt.${now.toISOString()}`)
        .select("id");
      if (error) throw dbError(error);
      return data.length === 1;
    },
    async releaseLease(materialId) {
      const { error } = await admin.from("materials").update({ convert_lease_until: null }).eq("id", materialId);
      if (error) throw dbError(error);
    },
    async pageState(materialId) {
      // PDF는 시험 합계 300쪽까지라 남은 쪽 목록이 한 번(1,000줄)에 든다
      const [total, pending] = await Promise.all([
        admin.from("material_pages").select("page_no", { count: "exact", head: true }).eq("material_id", materialId),
        admin.from("material_pages").select("page_no").eq("material_id", materialId).is("body", null).order("page_no"),
      ]);
      if (total.error) throw dbError(total.error);
      if (pending.error) throw dbError(pending.error);
      return { total: total.count ?? 0, pending: pending.data.map((p) => p.page_no) };
    },
    async download(path) {
      const { data, error } = await admin.storage.from(MATERIALS_BUCKET).download(path);
      if (error) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
    async savePages(materialId, pages) {
      const results = await Promise.all(
        pages.map((p) => admin.from("material_pages").update({ body: p.body }).eq("material_id", materialId).eq("page_no", p.page).is("body", null)),
      );
      for (const r of results) if (r.error) throw dbError(r.error);
    },
    async finishRound(materialId, result) {
      const { error } = await admin.from("materials").update({ convert_error: result.error, converted_by: result.convertedBy }).eq("id", materialId);
      if (error) throw dbError(error);
    },
  };
}

/**
 * S1 작업 시간 (FRD 9절 "교수의 준비 시간: S1·S2 화면에서 작업한 시간"). 설정 화면이 보이면 기록을 열고, 숨겨지거나 [선택 완료]를 누르면 닫는다.
 * 여러 날에 나눠 쓰면 기록이 여러 줄이 된다. 준비 시간은 끝 시각이 있는 줄을 더한다. 작성 중일 때만 연다.
 */
export async function startSetupSession(input: { examId: unknown }): Promise<{ ok: true; sessionId: number } | { ok: false }> {
  const professor = await requireProfessor();
  const examId = input?.examId;
  if (!isPositiveInt(examId)) return { ok: false };
  const { data: exam, error } = await professor.client.from("exams").select("status").eq("id", examId).maybeSingle();
  if (error) throw error;
  if (!exam || exam.status !== "draft") return { ok: false };
  const { data, error: insError } = await createAdminClient().from("work_sessions").insert({ exam_id: examId, stage: "setup" }).select("id").single();
  if (insError) throw insError;
  return { ok: true, sessionId: data.id };
}

export async function endSetupSession(input: { examId: unknown; sessionId: unknown }): Promise<void> {
  const professor = await requireProfessor();
  const { examId, sessionId } = input ?? {};
  if (typeof examId !== "number" || typeof sessionId !== "number" || !Number.isSafeInteger(examId) || !Number.isSafeInteger(sessionId)) return;
  await endSetupSessionRow(professor, examId, sessionId);
}

/** 그 시험의 열린 S1 기록이면 끝 시각을 적는다 (교수의 로그인 정보로 보이는지 먼저, 쓰기는 서버 열쇠로). */
async function endSetupSessionRow(professor: Professor, examId: number, sessionId: number): Promise<void> {
  const { data, error } = await professor.client
    .from("work_sessions")
    .select("started_at")
    .eq("id", sessionId)
    .eq("exam_id", examId)
    .eq("stage", "setup")
    .is("ended_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const ended = new Date(Math.max(Date.now(), new Date(data.started_at).getTime())).toISOString();
  const { error: upError } = await createAdminClient().from("work_sessions").update({ ended_at: ended }).eq("id", sessionId).is("ended_at", null);
  if (upError) throw upError;
}

function statusRepo(professor: Professor): StatusRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findExam(examId) {
      const { data, error } = await db.from("exams").select("status").eq("id", examId).maybeSingle();
      if (error) throw error;
      return data;
    },
    async readiness(examId) {
      const setup = await getExamSetup(professor, examId);
      if (!setup) throw new Error(`readiness: exam ${examId} not visible`);
      const [have, attempts] = await Promise.all([
        existingTranslationKeys(db, setup.doc),
        db.from("attempts").select("status, answers (id, scores (id))").eq("exam_id", examId),
      ]);
      if (attempts.error) throw attempts.error;
      // 자리는 번역을 만드는 쪽(translation-core)과 같은 목록이다
      return {
        doc: setup.doc,
        rules: setup.rules,
        materials: setup.materials.map((m) => ({ fileName: m.fileName, pages: m.pages, converted: m.converted })),
        missingTranslations: missingTranslationCounts(setup.doc, have),
        attempts: attempts.data.map((a) => ({ status: a.status, answers: a.answers.length, scoredAnswers: a.answers.filter((w) => w.scores.length > 0).length })),
      };
    },
    async changeStatus(examId, from, to) {
      const { data, error } = await admin.rpc("change_exam_status", { p_exam_id: examId, p_from: from, p_to: to, p_actor: "professor" });
      // 글자 없는 자료가 있으면 DB가 막는다 (마이그레이션 material_text, 예외 글에 이 낱말이 들어 있다)
      if (error?.message.includes(MATERIALS_NOT_CONVERTED)) return MATERIALS_NOT_CONVERTED;
      if (error) throw error;
      return data === true;
    },
    async unfinishedAttempts(examId) {
      const { data, error } = await db.from("attempts").select("id").eq("exam_id", examId).in("status", [...UNFINISHED]).order("id");
      if (error) throw error;
      return data.map((a) => a.id);
    },
    async finishAttempt(attemptId) {
      const submit = createSubmitRepo(admin);
      await finishAttemptOnClose(attemptId, {
        async attempt(id) {
          const { data, error } = await db.from("attempts").select("status, language").eq("id", id).single();
          if (error) throw error;
          return data;
        },
        async markTranslationMissed(id) {
          const { error } = await admin.from("attempts").update({ translation_check_missed_at: new Date().toISOString() }).eq("id", id).is("translation_check_missed_at", null);
          if (error) throw error;
        },
        changeStatus: (id, from, to) => submit.changeStatus(id, from, to, "professor"),
        split: (id, isFollowup) => splitIntoSentences(id, isFollowup, submit),
      });
    },
    endSetupSession: (examId, sessionId) => endSetupSessionRow(professor, examId, sessionId),
  };
}

function materialsRepo(professor: Professor): MaterialsRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findExam(examId) {
      const { data, error } = await db.from("exams").select("status").eq("id", examId).maybeSingle();
      if (error) throw error;
      return data;
    },
    async listMaterials(examId) {
      const { data, error } = await db.from("materials").select("id, kind, source_type, file_name, storage_path, material_pages (count)").eq("exam_id", examId).order("id");
      if (error) throw error;
      // 크기는 Storage에 적혀 있다. 버킷은 서버 열쇠로만 읽힌다 (시험이 이 교수의 것인지는 위에서 교수 로그인 정보로 봤다).
      const { data: files, error: listError } = await admin.storage.from(MATERIALS_BUCKET).list(`exams/${examId}`, { limit: 1000 });
      if (listError) throw listError;
      const size = new Map(files.map((f) => [`exams/${examId}/${f.name}`, Number((f.metadata as { size?: number } | null)?.size ?? 0)]));
      return data.map((m) => ({
        id: m.id,
        fileName: m.file_name,
        kind: m.kind as MaterialKind,
        sourceType: parseSourceType(m.source_type),
        pages: m.material_pages[0]?.count ?? 0,
        bytes: size.get(m.storage_path) ?? null,
      }));
    },
    async createUploadUrl(path) {
      const { data, error } = await admin.storage.from(MATERIALS_BUCKET).createSignedUploadUrl(path);
      if (error) throw error;
      return { token: data.token };
    },
    async download(path) {
      const { data, error } = await admin.storage.from(MATERIALS_BUCKET).download(path);
      if (error) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
    async isRegistered(path) {
      const { data, error } = await admin.from("materials").select("id").eq("storage_path", path).maybeSingle();
      if (error) throw error;
      return data !== null;
    },
    async insertMaterial(row) {
      const { data, error } = await admin
        .from("materials")
        .insert({ exam_id: row.examId, kind: row.kind, source_type: row.sourceType, file_name: row.fileName, storage_path: row.path, converted_by: row.convertedBy })
        .select("id")
        .single();
      if (error) throw error;
      // pdf는 body null(아직 안 옮김)로, md·html은 절 글자와 함께. page_no는 1..n
      const pages = row.bodies.map((body, i) => ({ material_id: data.id, page_no: i + 1, body }));
      const { error: pagesError } = await admin.from("material_pages").insert(pages);
      if (pagesError) {
        // 쪽 없는 강의자료가 남지 않게 되돌린다 (작성 중이라 지울 수 있다).
        await admin.from("materials").delete().eq("id", data.id);
        throw pagesError;
      }
      return data.id;
    },
    async deleteMaterial(materialId) {
      const { error } = await admin.from("materials").delete().eq("id", materialId);
      if (error) throw error;
    },
  };
}

/** 학생별 시간 연장 (extension-core). 여러 응시에 같은 분·사유로 한 번에. 잘못 넣었으면 음수로 바로잡는다, 사유 필수. */
export async function addTimeExtensions(input: { examId: unknown; attemptIds: unknown; minutes: unknown; reason: unknown }): Promise<ExtensionResult> {
  return addTimeExtensionsCore(input, extensionRepo(await requireProfessor()));
}

/** time_extensions_check 트리거가 거절할 때 내는 SQLSTATE (마이그레이션 time_extension_guard). */
const TIME_EXTENSION_REFUSED = "AX001";

/** 확인은 교수의 로그인 정보로(RLS가 자기 시험의 응시만 보여 준다), 넣기는 서버 열쇠로 한 번에. */
function extensionRepo(professor: Professor): ExtensionRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findExamStatus(examId) {
      const { data, error } = await db.from("exams").select("status").eq("id", examId).maybeSingle();
      if (error) throw error;
      return data?.status ?? null;
    },
    async findAttempts(examId, attemptIds) {
      const { data, error } = await db
        .from("attempts")
        .select("id, pseudonym, status, time_extensions (seconds)")
        .eq("exam_id", examId)
        .in("id", attemptIds);
      if (error) throw error;
      return data.map((a) => ({ id: a.id, pseudonym: a.pseudonym, status: a.status, extensionSeconds: a.time_extensions.map((x) => x.seconds) }));
    },
    async insert(rows) {
      // 응시 번호 순으로 넣는다: 트리거가 줄마다 응시를 잠그므로, 두 묶음이 겹쳐도 같은 순서로 잠가 교착을 피한다.
      const sorted = [...rows].sort((a, b) => a.attemptId - b.attemptId);
      const { error } = await admin.from("time_extensions").insert(sorted.map((r) => ({ attempt_id: r.attemptId, seconds: r.seconds, reason: r.reason })));
      if (error?.code === TIME_EXTENSION_REFUSED) return false;
      if (error) throw error;
      return true;
    },
  };
}

/** 점수 넣기 (넣을 때마다 한 줄, 가장 최근 줄이 지금 점수). workSessionId를 주면 그 응시의 점수가 다 찼을 때 채점 시간을 끝낸다. */
export async function saveScore(input: { answerId: number; points: number; memo: string; workSessionId?: number }): Promise<GradingWriteResult> {
  return saveScoreCore(input, gradingRepo(await requireProfessor()));
}

/** 답안지를 열었을 때 채점 시간 시작 (FRD 9절 "시간 기록"). 채점할 수 없는 응시이거나 하이라이트가 다 준비되기 전이면 열지 않는다. */
export async function startGrading(input: { attemptId: number }): Promise<{ ok: true; workSessionId: number } | Extract<GradingWriteResult, { ok: false }>> {
  return startGradingCore(input, gradingRepo(await requireProfessor()));
}

/** 하이라이트 켬·끔 배정 (highlights-core). 어느 쪽인지는 서버의 crypto 난수로 정한다. */
export async function assignHighlights(input: { examId: unknown }): Promise<AssignResult> {
  return assignHighlightsCore(input, highlightsRepo(await requireProfessor()), () => randomInt(0, 2 ** 32) / 2 ** 32);
}

function highlightsRepo(professor: Professor): HighlightsRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findExam(examId) {
      const { data, error } = await db.from("exams").select("status").eq("id", examId).maybeSingle();
      if (error) throw error;
      return data;
    },
    async listAttempts(examId) {
      // 분량 = 제출한 답안 문장(확인 답변 말고) 글자 수 합. 완료된 응시는 제출 때 문장으로 나뉘어 있다.
      const { data, error } = await db
        .from("attempts")
        .select("id, status, highlights_on, highlights_excluded_at, answers (scores (id), sentences (body, is_followup)), work_sessions (stage)")
        .eq("exam_id", examId);
      if (error) throw error;
      return data.map((a) => ({
        ...splitRow(a),
        attemptId: a.id,
        length: a.answers.reduce((sum, w) => sum + w.sentences.filter((x) => !x.is_followup).reduce((n, x) => n + [...x.body].length, 0), 0),
      }));
    },
    async assign(examId, on, off) {
      const { error } = await admin.rpc("assign_highlights", { p_exam_id: examId, p_on: on, p_off: off });
      if (!error) return "ok";
      if (/grading has started|already assigned|not grading|do not match/.test(error.message)) return "conflict";
      throw error;
    },
  };
}

/** [하이라이트 없이 채점 (측정에서 제외)] (highlights-core). 한 번 적으면 되돌릴 수 없다. */
export async function excludeHighlights(input: { attemptId: unknown }): Promise<ExcludeResult> {
  return excludeHighlightsCore(input, excludeRepo(await requireProfessor()));
}

/** 확인은 교수의 로그인 정보로, 적기는 서버 열쇠로. 두 번 적기는 "비어 있을 때만"과 DB guard_attempt(한 번 적으면 고정)가 막는다. */
function excludeRepo(professor: Professor): ExcludeRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAttempt(attemptId) {
      const { data, error } = await db
        .from("attempts")
        .select("status, highlights_excluded_at, exams!inner (status), work_sessions (stage)")
        .eq("id", attemptId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        examStatus: data.exams.status,
        attemptStatus: data.status,
        excluded: data.highlights_excluded_at !== null,
        opened: data.work_sessions.some((w) => w.stage === "grading"),
      };
    },
    async exclude(attemptId) {
      const { data, error } = await admin
        .from("attempts")
        .update({ highlights_excluded_at: new Date().toISOString() })
        .eq("id", attemptId)
        .is("highlights_excluded_at", null)
        .select("id");
      if (error) throw error;
      return data.length === 1;
    },
  };
}

/** 누수 점검 회차에 교수의 선택 적기 (leak-check-core). 한 번 적으면 고칠 수 없다. */
export async function decideLeakRun(input: { runId: unknown; decision: unknown }): Promise<LeakDecideResult> {
  return decideLeakRunCore(input, leakDecideRepo(await requireProfessor()));
}

/** 확인은 교수의 로그인 정보로(RLS: 자기 시험의 회차만 보인다), 적기는 서버 열쇠로. 두 번 적기는 "비어 있을 때만"과 DB fill_once가 막는다. */
function leakDecideRepo(professor: Professor): LeakDecideRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findRun(runId) {
      const { data: run, error } = await db.from("leak_check_runs").select("subquestion_id").eq("id", runId).maybeSingle();
      if (error) throw error;
      if (!run) return null;
      const { data: s, error: sError } = await db
        .from("subquestions")
        .select(`${LEAK_SUB_SELECT}, questions (position, exams (status))` as const)
        .eq("id", run.subquestion_id)
        .maybeSingle();
      if (sError) throw sError;
      if (!s?.questions?.exams) return null;
      return { examStatus: s.questions.exams.status, sub: leakSubSource(s.questions.position, s) };
    },
    async decide(runId, decision) {
      const { data, error } = await admin
        .from("leak_check_runs")
        .update({ decision, decided_at: new Date().toISOString() })
        .eq("id", runId)
        .is("decision", null)
        .select("id");
      if (error) throw error;
      return data.length === 1;
    },
  };
}

/** 직접 물어볼 학생 체크 (direct-ask-core). 한 번 적으면 풀 수 없다. */
export async function markDirectAsk(input: { attemptId: unknown; reason: unknown }): Promise<DirectAskResult> {
  return markDirectAskCore(input, directAskRepo(await requireProfessor()));
}

/** 직접 물어본 결과 한 줄 (한 번만). */
export async function writeDirectAskResult(input: { attemptId: unknown; reason: unknown; result: unknown }): Promise<DirectAskResult> {
  return writeDirectAskResultCore(input, directAskRepo(await requireProfessor()));
}

/** 확인은 교수의 로그인 정보로, 적기는 서버 열쇠로. 같은 이유는 DB의 유일 규칙이, 결과 두 번 적기는 "비어 있을 때만"이 막는다. */
function directAskRepo(professor: Professor): DirectAskRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAttempt(attemptId) {
      const { data, error } = await db.from("attempts").select("status, language").eq("id", attemptId).maybeSingle();
      if (error) throw error;
      return data;
    },
    async insert(attemptId, reason) {
      const { error } = await admin.from("direct_asks").insert({ attempt_id: attemptId, reason });
      if (error?.code === "23505") return false;
      if (error) throw error;
      return true;
    },
    async setResult(attemptId, reason, result) {
      const { data, error } = await admin
        .from("direct_asks")
        .update({ result, result_at: new Date().toISOString() })
        .eq("attempt_id", attemptId)
        .eq("reason", reason)
        .is("result", null)
        .select("id");
      if (error) throw error;
      return data.length === 1;
    },
  };
}

/** 확신 전·후 적기 (confidence-core). */
export async function recordConfidence(input: { attemptId: unknown; phase: unknown; value: unknown }): Promise<ConfidenceResult> {
  return recordConfidenceCore(input, confidenceRepo(await requireProfessor()));
}

/** 읽기는 교수의 로그인 정보로, 적기는 서버 열쇠로. 적을 때 비어 있는 칸에만 적어 두 요청이 겹쳐도 하나만 남는다. */
function confidenceRepo(professor: Professor): ConfidenceRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAttempt(attemptId) {
      const { data, error } = await db.from("attempts").select("status, exams!inner (status)").eq("id", attemptId).maybeSingle();
      if (error) throw error;
      return data ? { examStatus: data.exams.status, attemptStatus: data.status } : null;
    },
    async findConfidenceRow(attemptId) {
      const { data, error } = await db.from("work_sessions").select("id, stage, confidence_before, confidence_after").eq("attempt_id", attemptId).eq("stage", "grading");
      if (error) throw error;
      // 고르는 규칙은 읽기 화면과 같다 (confidence-core)
      const row = confidenceRow(data);
      return row && row.confidence_before !== null ? { sessionId: row.id, before: row.confidence_before, after: row.confidence_after } : null;
    },
    async latestSession(attemptId) {
      const { data, error } = await db
        .from("work_sessions")
        .select("id")
        .eq("attempt_id", attemptId)
        .eq("stage", "grading")
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data?.id ?? null;
    },
    async setBefore(sessionId, value) {
      const { data, error } = await admin
        .from("work_sessions")
        .update({ confidence_before: value })
        .eq("id", sessionId)
        .is("confidence_before", null)
        .select("id");
      // 같은 응시의 다른 줄에 먼저 적혔으면 응시마다 한 쌍 규칙(work_sessions_confidence_once_idx)이 막는다.
      if (error?.code === "23505") return false;
      if (error) throw error;
      return data.length === 1;
    },
    async setAfter(sessionId, value) {
      const { data, error } = await admin
        .from("work_sessions")
        .update({ confidence_after: value })
        .eq("id", sessionId)
        .not("confidence_before", "is", null)
        .is("confidence_after", null)
        .select("id");
      if (error) throw error;
      return data.length === 1;
    },
  };
}

/** 확인(find·all)은 교수의 로그인 정보로, 쓰기(insert·end)는 서버 열쇠로 (서버 규칙 4). */
function gradingRepo(professor: Professor): GradingRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAnswer(answerId) {
      const { data, error } = await db
        .from("answers")
        .select("id, attempt_id, attempts!inner (exam_id, status, exams!inner (status)), subquestions!inner (rubric_items (points))")
        .eq("id", answerId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        answerId: data.id,
        attemptId: data.attempt_id,
        examId: data.attempts.exam_id,
        examStatus: data.attempts.exams.status,
        attemptStatus: data.attempts.status,
        maxPoints: sumPoints(data.subquestions.rubric_items.map((r) => Number(r.points))),
      };
    },
    async insertScore(row) {
      const { error } = await admin.from("scores").insert({ answer_id: row.answerId, points: row.points, memo: row.memo });
      if (!error) return "ok";
      if (error.message.includes("score is not allowed")) return "conflict"; // DB 규칙 scores_stage (마이그레이션 20261120013019)
      throw error;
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
      const { data, error } = await db.from("attempts").select("exam_id, status, exams!inner (status)").eq("id", attemptId).maybeSingle();
      if (error) throw error;
      return data ? { examId: data.exam_id, examStatus: data.exams.status, attemptStatus: data.status } : null;
    },
    async listReady(examId) {
      const { data, error } = await db.from("attempts").select("status, highlights_excluded_at, answers (highlight_runs (answer_id))").eq("exam_id", examId);
      if (error) throw error;
      return data.map(readyRow);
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
 * 화면은 제목과 시험ID를 먼저 받고 만든다. 시험 시간은 기본 60분, 설정 화면에서 고친다.
 * 시험ID가 다른 시험과 겹치면(대소문자 무시) code_taken.
 */
export async function createExam(input: {
  title: unknown;
  durationMinutes?: unknown;
  examCode: unknown;
}): Promise<{ ok: true; examId: number } | { ok: false; reason: "invalid" | "bad_exam_code" | "code_taken" }> {
  const parsed = parseNewExam({ title: input?.title, durationMinutes: input?.durationMinutes ?? DEFAULT_DURATION_MINUTES, examCode: input?.examCode });
  if (!parsed.ok) return parsed;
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
    .insert({
      professor_id: professor.professorId,
      title: parsed.title,
      duration_minutes: parsed.durationMinutes,
      exam_code: parsed.examCode,
      rulebook_version: rulebook.version,
    })
    .select("id")
    .single();
  if (error && isExamCodeTaken(error)) return { ok: false, reason: "code_taken" };
  if (error) throw error;
  return { ok: true, examId: data.id };
}

const isExamCodeTaken = (e: { code?: string; message: string }) => e.code === "23505" && e.message.includes("exams_exam_code_key");

/** 시험ID 바꾸기. 작성 중·점검 중에만 (그새 준비 완료로 넘어갔으면 DB 트리거가 막는다). */
export async function changeExamCode(input: {
  examId: unknown;
  examCode: unknown;
}): Promise<{ ok: true } | { ok: false; reason: "invalid" | "bad_exam_code" | "not_found" | "locked" | "code_taken" }> {
  const examId = input?.examId;
  if (!isPositiveInt(examId)) return { ok: false, reason: "invalid" };
  const examCode = parseExamCode(input?.examCode);
  if (!examCode) return { ok: false, reason: "bad_exam_code" };
  const professor = await requireProfessor();
  const { data: exam, error } = await professor.client.from("exams").select("status").eq("id", examId).maybeSingle();
  if (error) throw error;
  if (!exam) return { ok: false, reason: "not_found" };
  if (!examCodeEditable(exam.status)) return { ok: false, reason: "locked" };
  const { error: upError } = await createAdminClient().from("exams").update({ exam_code: examCode }).eq("id", examId);
  if (upError && isExamCodeTaken(upError)) return { ok: false, reason: "code_taken" };
  if (upError && upError.message.includes("exam_code is fixed")) return { ok: false, reason: "locked" };
  if (upError) throw upError;
  return { ok: true };
}

/**
 * 점수 CSV의 학번·이름 (FRD 11절: 교수는 채점 완료 뒤 점수 CSV에서 학번·이름을 본다).
 * 교수의 로그인 정보로 자기 시험이고 채점 완료인지 먼저 보고, 그때만 서버 열쇠로 실명 대응표를 읽는다. 아니면 null.
 * 응시 번호 → 학번·이름.
 */
export async function identitiesForScoresCsv(professor: Professor, examId: number): Promise<Map<number, { studentNo: string; name: string }> | null> {
  if (!isPositiveInt(examId)) return null;
  const { data: exam, error } = await professor.client.from("exams").select("status").eq("id", examId).eq("professor_id", professor.professorId).maybeSingle();
  if (error) throw error;
  if (!exam || exam.status !== "graded") return null;
  const { data, error: idError } = await createAdminClient().from("attempt_identities").select("attempt_id, student_no, name").eq("exam_id", examId);
  if (idError) throw idError;
  return new Map(data.map((r) => [r.attempt_id, { studentNo: r.student_no, name: r.name ?? "" }]));
}

/** S1 저장 (문항·소문항·채점 기준·묶음·공통 확인 질문·시험 제목과 시간). 작성 중이면 전부, 점검 중이면 묶음만. */
export async function saveExamSetup(input: { examId: unknown; doc: unknown }): Promise<SetupSaveResult> {
  return saveSetupCore(input, setupRepo(await requireProfessor()));
}

/**
 * [AI로 나누기] (rubric-split-core): 채점 기준 문장을 항목으로 나눠 제안한다. DB에는 쓰지 않는다 (ai_calls 기록만).
 * 시험 확인은 설정 저장과 같은 findExam (교수의 로그인 정보로).
 */
export async function splitRubric(input: { examId: unknown; sentence: unknown; passage: unknown; prompt: unknown }): Promise<RubricSplitResult> {
  const professor = await requireProfessor();
  const call = createClaudeCall(createAdminClient());
  return splitRubricCore(input, setupRepo(professor), {
    prompt: CURRENT_RUBRIC_SPLIT_PROMPT,
    split: (inp, scope) => splitRubricText(inp, scope, { call }),
  });
}

/** 확인(findExam·loadDoc)은 교수의 로그인 정보로, 쓰기(save)는 서버 열쇠로 (서버 규칙 4). */
function setupRepo(professor: Professor): SetupRepo {
  const db = professor.client;
  return {
    async findExam(examId) {
      const { data, error } = await db.from("exams").select("status, rulebooks (rules)").eq("id", examId).maybeSingle();
      if (error) throw error;
      return data ? { status: data.status, rules: (data.rulebooks as unknown as { rules: Rulebook }).rules } : null;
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

// ── S2 확인 질문 샘플 (followup-samples-core) ──

const isLockError = (e: { message: string }) => e.message.includes("exam content is locked");

/** [샘플 만들기]: 예시 답안 1번 + 확인 질문 최대 3번 부른다. 질문만 followup_samples에 넣는다 (예시 답안은 응답으로만). */
export async function makeFollowupSamples(input: { subquestionId: unknown }): Promise<MakeSamplesResult> {
  const professor = await requireProfessor();
  const admin = createAdminClient();
  const call = createClaudeCall(admin);
  return makeFollowupSamplesCore(input, samplesRepo(professor), {
    examplePrompt: CURRENT_EXAMPLE_ANSWER_PROMPT,
    followupPrompt: CURRENT_FOLLOWUP_PROMPT,
    makeExamples: (inp, scope) => makeExampleAnswers(inp, scope, { call }),
    generate: (inp, scope) => generateFollowupQuestion(inp, scope, { call }),
  });
}

/** 확인은 교수의 로그인 정보로(RLS: 자기 시험의 소문항만), 넣기는 서버 열쇠로. 잠금은 DB(lock_exam_content)가 다시 본다. */
function samplesRepo(professor: Professor): SamplesRepo {
  const db = professor.client;
  return {
    async findSub(subquestionId) {
      const { data: s, error } = await db
        .from("subquestions")
        .select(`${LEAK_SUB_SELECT}, char_limit, questions (position, passage, exam_id, exams (status, rulebooks (rules)))` as const)
        .eq("id", subquestionId)
        .maybeSingle();
      if (error) throw error;
      if (!s?.questions?.exams) return null;
      return {
        examId: s.questions.exam_id,
        examStatus: s.questions.exams.status,
        sub: leakSubSource(s.questions.position, s),
        passage: s.questions.passage,
        charLimit: s.char_limit,
        rules: (s.questions.exams.rulebooks as unknown as { rules: SampleSubContext["rules"] }).rules,
      };
    },
    async insertSample(subquestionId, row) {
      const { data, error } = await createAdminClient()
        .from("followup_samples")
        .insert({ subquestion_id: subquestionId, kind: row.kind, body: row.body, is_common: false })
        .select("id")
        .single();
      if (!error) return data.id;
      if (isLockError(error)) return "locked";
      throw error;
    },
  };
}

/** 샘플을 공통 질문으로 고르거나 뺀다. */
export async function setFollowupCommon(input: { sampleId: unknown; isCommon: unknown }): Promise<CommonResult> {
  return setFollowupCommonCore(input, commonRepo(await requireProfessor()));
}

function commonRepo(professor: Professor): CommonRepo {
  const db = professor.client;
  return {
    async findSample(sampleId) {
      const { data, error } = await db
        .from("followup_samples")
        .select("is_common, subquestion_id, subquestions (questions (exams (status)))")
        .eq("id", sampleId)
        .maybeSingle();
      if (error) throw error;
      const status = data?.subquestions?.questions?.exams?.status;
      if (!data || !status) return null;
      const { count, error: cError } = await db
        .from("followup_samples")
        .select("id", { count: "exact", head: true })
        .eq("subquestion_id", data.subquestion_id)
        .eq("is_common", true);
      if (cError) throw cError;
      return { examStatus: status, isCommon: data.is_common, commonCount: count ?? 0 };
    },
    async setCommon(sampleId, isCommon) {
      const { error } = await createAdminClient().from("followup_samples").update({ is_common: isCommon }).eq("id", sampleId);
      if (!error) return "ok";
      if (isLockError(error)) return "locked";
      throw error;
    },
  };
}
