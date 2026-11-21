import "server-only";

import { createAdminClient } from "../../supabase/admin";
import { excludeHighlightsCore, type ExcludeRepo, type ExcludeResult } from "../highlights-core";
import { requireProfessor, type Professor } from "../read/auth";
import { must } from "../../supabase/must";

// [하이라이트 없이 채점] (highlights-core). 쓰기 순서는 shared.ts 머리말.

/** [하이라이트 없이 채점] (highlights-core). 한 번 적으면 되돌릴 수 없다. */
export async function excludeHighlights(input: { attemptId: unknown }): Promise<ExcludeResult> {
  return excludeHighlightsCore(input, excludeRepo(await requireProfessor()));
}

/** 확인은 교수의 로그인 정보로, 적기는 서버 열쇠로. 두 번 적기는 "비어 있을 때만"과 DB guard_attempt(한 번 적으면 고정)가 막는다. */
function excludeRepo(professor: Professor): ExcludeRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    async findAttempt(attemptId) {
      const attempt = must(
        await db.from("attempts").select("status, highlights_excluded_at, exams!inner (status), work_sessions (stage)").eq("id", attemptId).maybeSingle(),
      );
      if (!attempt) return null;
      return {
        examStatus: attempt.exams.status,
        attemptStatus: attempt.status,
        excluded: attempt.highlights_excluded_at !== null,
        opened: attempt.work_sessions.some((w) => w.stage === "grading"),
      };
    },
    async exclude(attemptId) {
      const updated = must(
        await admin.from("attempts").update({ highlights_excluded_at: new Date().toISOString() }).eq("id", attemptId).is("highlights_excluded_at", null).select("id"),
      );
      return updated.length === 1;
    },
  };
}
