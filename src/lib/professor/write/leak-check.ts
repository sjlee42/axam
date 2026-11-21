import "server-only";

import { createAdminClient } from "../../supabase/admin";
import { decideLeakRunCore, type LeakDecideRepo, type LeakDecideResult } from "../leak-check-core";
import { requireProfessor, type Professor } from "../read/auth";
import { LEAK_SUB_SELECT, leakSubSource } from "../read/leak-check";
import { must } from "../../supabase/must";

// 누수 점검 회차에 교수의 선택 적기 (leak-check-core). 쓰기 순서는 shared.ts 머리말.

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
      const run = must(await db.from("leak_check_runs").select("subquestion_id").eq("id", runId).maybeSingle());
      if (!run) return null;
      const sub = must(
        await db
          .from("subquestions")
          .select(`${LEAK_SUB_SELECT}, questions (position, exams (status))` as const)
          .eq("id", run.subquestion_id)
          .maybeSingle(),
      );
      if (!sub?.questions?.exams) return null;
      return { examStatus: sub.questions.exams.status, sub: leakSubSource(sub.questions.position, sub) };
    },
    async decide(runId, decision) {
      const updated = must(
        await admin.from("leak_check_runs").update({ decision, decided_at: new Date().toISOString() }).eq("id", runId).is("decision", null).select("id"),
      );
      return updated.length === 1;
    },
  };
}
