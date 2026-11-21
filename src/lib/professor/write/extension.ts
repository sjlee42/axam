import "server-only";

import { createAdminClient } from "../../supabase/admin";
import { isTimeExtensionRefused } from "../../db-errors";
import { addTimeExtensionsCore, type ExtensionRepo, type ExtensionResult } from "../extension-core";
import { requireProfessor, type Professor } from "../read/auth";
import { findVisibleExam } from "./shared";
import { must } from "../../supabase/must";

// 학생별 시간 연장 (extension-core). 쓰기 순서는 shared.ts 머리말.

/** 학생별 시간 연장 (extension-core). 여러 응시에 같은 분·사유로 한 번에. 잘못 넣었으면 음수로 바로잡는다, 사유 필수. */
export async function addTimeExtensions(input: { examId: unknown; attemptIds: unknown; minutes: unknown; reason: unknown }): Promise<ExtensionResult> {
  return addTimeExtensionsCore(input, extensionRepo(await requireProfessor()));
}

/** 확인은 교수의 로그인 정보로(RLS가 자기 시험의 응시만 보여 준다), 넣기는 서버 열쇠로 한 번에. */
function extensionRepo(professor: Professor): ExtensionRepo {
  const db = professor.client;
  const admin = createAdminClient();
  return {
    findExamStatus: async (examId) => (await findVisibleExam(db, examId))?.status ?? null,
    async findAttempts(examId, attemptIds) {
      const rows = must(await db.from("attempts").select("id, pseudonym, status, time_extensions (seconds)").eq("exam_id", examId).in("id", attemptIds));
      return rows.map((a) => ({ id: a.id, pseudonym: a.pseudonym, status: a.status, extensionSeconds: a.time_extensions.map((x) => x.seconds) }));
    },
    async insert(rows) {
      // 응시 번호 순으로 넣는다: 트리거가 줄마다 응시를 잠그므로, 두 묶음이 겹쳐도 같은 순서로 잠가 교착을 피한다.
      const sorted = [...rows].sort((a, b) => a.attemptId - b.attemptId);
      const { error } = await admin.from("time_extensions").insert(sorted.map((r) => ({ attempt_id: r.attemptId, seconds: r.seconds, reason: r.reason })));
      if (error && isTimeExtensionRefused(error)) return false;
      if (error) throw error;
      return true;
    },
  };
}
