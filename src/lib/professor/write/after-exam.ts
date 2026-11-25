import "server-only";

import { processAttemptCore } from "../../after-exam-core";
import { createAfterExamRepo } from "../../after-exam-repo";
import { createClaudeCall } from "../../ai/server";
import { classifySentences } from "../../exam-ai/highlight";
import { CURRENT_HIGHLIGHT_PROMPT } from "../../exam-ai/highlight-prompt";
import { judgeFollowupAnswer, judgeFollowupRounds } from "../../exam-ai/verdict";
import { CURRENT_VERDICT_PROMPT, CURRENT_VERDICT_ROUNDS_PROMPT } from "../../exam-ai/verdict-prompt";
import { createAdminClient } from "../../supabase/admin";
import { must } from "../../supabase/must";
import { runAfterExamCore, type AfterExamRunResult } from "../after-exam-run-core";
import { requireProfessor } from "../read/auth";

/**
 * 학생 목록의 [하이라이트 만들기] (after-exam-run-core): 끝난 응시마다 채점 기준에 맞춘 하이라이트와 확인 답 일치 판정을 만든다.
 * 시험·응시가 보이는지는 교수의 로그인 정보로 (RLS: 자기 시험만). 하이라이트·판정 쓰기와 AI 호출 기록은 서버 열쇠로 (scripts/after_exam.ts와 같은 조립).
 * 화면의 서버 액션 한도는 prof/exams/[examId]/page.tsx의 maxDuration.
 */
export async function runAfterExam(input: { examId: unknown }): Promise<AfterExamRunResult> {
  const professor = await requireProfessor();
  const admin = createAdminClient();
  const call = createClaudeCall(admin);
  const repo = createAfterExamRepo(admin);
  const deps = {
    prompts: { verdict: CURRENT_VERDICT_PROMPT, verdictRounds: CURRENT_VERDICT_ROUNDS_PROMPT, highlight: CURRENT_HIGHLIGHT_PROMPT },
    judge: (inp: Parameters<typeof judgeFollowupAnswer>[0], scope: Parameters<typeof judgeFollowupAnswer>[1]) => judgeFollowupAnswer(inp, scope, { call }),
    judgeRounds: (inp: Parameters<typeof judgeFollowupRounds>[0], scope: Parameters<typeof judgeFollowupRounds>[1]) => judgeFollowupRounds(inp, scope, { call }),
    classify: (inp: Parameters<typeof classifySentences>[0], scope: Parameters<typeof classifySentences>[1]) => classifySentences(inp, scope, { call }),
  };

  return runAfterExamCore(
    input,
    {
      async findExamStatus(examId) {
        const exam = must(await professor.client.from("exams").select("status").eq("id", examId).maybeSingle());
        return exam?.status ?? null;
      },
      async listTargetAttempts(examId) {
        const rows = must(
          await professor.client.from("attempts").select("id").eq("exam_id", examId).eq("status", "completed").is("highlights_excluded_at", null).order("id"),
        );
        return rows.map((r) => r.id);
      },
    },
    (attemptId) => processAttemptCore(attemptId, repo, deps),
  );
}
