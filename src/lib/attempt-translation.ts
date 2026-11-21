import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClaudeCall } from "./ai/server";
import { translateAttemptCore, type AttemptTranslationResult } from "./attempt-translation-core";
import { createAttemptTranslationRepo } from "./attempt-translation-repo";
import { backTranslate, checkMeaning, translateSentences } from "./exam-ai/translate";
import { ANSWER_TRANSLATION_PROMPT, BACK_TRANSLATION_PROMPT, MEANING_CHECK_PROMPT } from "./exam-ai/translate-prompt";
import type { Database } from "./supabase/database.types";

// 답안 번역 조립 하나: core(attempt-translation-core) + repo(attempt-translation-repo) + Claude 호출과 지시문.
// 학생 번역 확인(student/exam.ts, check: true)과 교수 답안지의 [번역 만들기](professor/write/translation.ts, check: false)가 같이 부른다.
// db는 서버 열쇠 클라이언트로, 부르는 쪽이 만들어 넘긴다 (서버 규칙 5: 서버 열쇠는 학생 모듈·교수 쓰기 모듈에서만).
export async function runAttemptTranslation(db: SupabaseClient<Database>, attemptId: number, opts: { check: boolean }): Promise<AttemptTranslationResult> {
  const call = createClaudeCall(db);
  return translateAttemptCore(
    attemptId,
    createAttemptTranslationRepo(db),
    {
      prompts: { answer: ANSWER_TRANSLATION_PROMPT, back: BACK_TRANSLATION_PROMPT, check: MEANING_CHECK_PROMPT },
      translate: (input, scope) => translateSentences(input, scope, { call }),
      back: (input, scope) => backTranslate(input, scope, { call }),
      check: (input, scope) => checkMeaning(input, scope, { call }),
    },
    opts,
  );
}
