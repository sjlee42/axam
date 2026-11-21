import "server-only";

import { createClaudeCall } from "../../ai/server";
import { runAttemptTranslation } from "../../translation/attempt";
import { createAttemptTranslationRepo, examGlossary } from "../../translation/attempt-repo";
import { translateSentences } from "../../exam-ai/translate-answer";
import { translateContent } from "../../exam-ai/translate-content";
import { extractGlossary } from "../../exam-ai/translate-glossary";
import { ANSWER_TRANSLATION_PROMPT, CONTENT_TRANSLATION_PROMPT, GLOSSARY_PROMPT } from "../../exam-ai/translate-prompt";
import { loadMaterialDocs } from "../../materials/repo";
import { GLOSSARY_TIMEOUT_MS } from "../../rules";
import { createAdminClient } from "../../supabase/admin";
import { requireProfessor, type Professor } from "../read/auth";
import { existingTranslationKeys, getExamSetup } from "../read/setup";
import {
  retranslateSentenceCore,
  translateSheetCore,
  type RetranslateResult,
  type SheetTranslationRepo,
  type SheetTranslationResult,
} from "../sheet-translation-core";
import { translateExamContentCore, type ContentRepo, type TranslateContentResult } from "../translation-core";
import { must } from "../../supabase/must";

// 번역 쓰기: 문항 번역(translation-core)과 답안지 번역(sheet-translation-core). 쓰기 순서는 shared.ts 머리말.

/**
 * 문항 번역 만들기 (translation-core): 준비 완료에서 개념어 대응표(없으면 먼저 한 번)와 제시문·질문·범위 안내·공통 확인 질문의 영어·중국어.
 * 다 있으면 [응시 열기]가 된다. 이미 있는 번역·대응표는 덮어쓰지 않고 빠진 것만 넣는다.
 * 대응표 뽑기만 긴 시간 제한(GLOSSARY_TIMEOUT_MS)으로 부른다. 화면의 서버 액션 한도는 setup/page.tsx maxDuration.
 */
export async function translateExamContent(input: { examId: unknown; languages: unknown }): Promise<TranslateContentResult> {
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
        const rows = must(await admin.from("sentence_translations").select("body").eq("sentence_id", sentenceId).order("id"));
        return rows.map((r) => r.body);
      },
    },
    { prompt: ANSWER_TRANSLATION_PROMPT, translate: (inp, scope) => translateSentences(inp, scope, { call }) },
  );
}

/** 응시가 보이는지는 교수의 로그인 정보로 (RLS가 자기 시험의 응시만 보여 준다). 번역 쓰기는 서버 열쇠로. */
function sheetTranslationRepo(professor: Professor): SheetTranslationRepo {
  return {
    async findAttemptStatus(examId, attemptId) {
      const attempt = must(await professor.client.from("attempts").select("status").eq("id", attemptId).eq("exam_id", examId).maybeSingle());
      return attempt?.status ?? null;
    },
  };
}

function contentRepo(professor: Professor): ContentRepo {
  const docs = new Map<number, Awaited<ReturnType<typeof getExamSetup>>>();
  return {
    async findExam(examId) {
      const setup = await getExamSetup(professor, examId);
      docs.set(examId, setup);
      return setup ? { status: setup.exam.status, doc: setup.doc, rules: setup.rules, foreignLanguages: setup.exam.foreignLanguages } : null;
    },
    async existing(examId) {
      const setup = docs.get(examId) ?? (await getExamSetup(professor, examId));
      return setup ? existingTranslationKeys(professor.client, setup.doc) : new Set();
    },
    async insert(rows) {
      if (rows.length === 0) return;
      // 같은 자리에 그사이 다른 요청이 넣었으면 건너뛴다 (덮어쓰지 않는다). 응시가 열린 뒤면 DB가 막는다(content_translations_lock).
      must(
        await createAdminClient()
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
          ),
      );
    },
    // 대응표는 서버가 읽고 쓴다 (교수의 로그인 정보로 시험이 보이는 것은 findExam에서 확인했다).
    glossary: (examId) => examGlossary(createAdminClient(), examId),
    materials: (examId) => loadMaterialDocs(createAdminClient(), examId),
    async saveGlossary(examId, promptVersion, terms) {
      // 응시가 열린 뒤면 DB가 막는다 (exam_glossaries_lock).
      must(
        await createAdminClient()
          .from("exam_glossaries")
          .upsert({ exam_id: examId, prompt_version: promptVersion, terms }, { onConflict: "exam_id", ignoreDuplicates: true }),
      );
    },
  };
}
