// session-core의 AttemptRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것.
// 클라이언트는 받아서 쓴다: 앱은 session.ts가 createAdminClient()를, 확인 스크립트는 자기 클라이언트를 넘긴다.
// 학생 화면용 코드가 읽는 표만 읽는다 (서버 규칙 2): attempts, exams, time_extensions.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../supabase/database.types";
import type { AttemptRecord, AttemptRepo } from "./session-core";

type Db = SupabaseClient<Database>;

const SELECT =
  "id, exam_id, access_code, pseudonym, status, session_no, language, started_at, followup_started_at, " +
  "exams!inner (status, duration_minutes), time_extensions (seconds)";

type Row = {
  id: number;
  exam_id: number;
  access_code: string;
  pseudonym: string;
  status: AttemptRecord["status"];
  session_no: number;
  language: AttemptRecord["language"];
  started_at: string | null;
  followup_started_at: string | null;
  exams: { status: AttemptRecord["examStatus"]; duration_minutes: number };
  time_extensions: { seconds: number }[];
};

function toRecord(r: Row): AttemptRecord {
  return {
    id: r.id,
    examId: r.exam_id,
    examStatus: r.exams.status,
    accessCode: r.access_code,
    pseudonym: r.pseudonym,
    status: r.status,
    sessionNo: r.session_no,
    language: r.language,
    startedAt: r.started_at ? new Date(r.started_at) : null,
    followupStartedAt: r.followup_started_at ? new Date(r.followup_started_at) : null,
    durationMinutes: r.exams.duration_minutes,
    extensionSeconds: r.time_extensions.map((t) => t.seconds),
  };
}

export function createAttemptRepo(db: Db): AttemptRepo {
  async function findOne(column: "access_code" | "id", value: string | number): Promise<AttemptRecord | null> {
    const { data, error } = await db.from("attempts").select(SELECT).eq(column, value).maybeSingle();
    if (error) throw new Error(`attempts lookup failed: ${error.message}`);
    return data ? toRecord(data as unknown as Row) : null;
  }

  return {
    findByCode: (accessCode) => findOne("access_code", accessCode),
    findById: (attemptId) => findOne("id", attemptId),

    async bumpSessionNo(attemptId, from) {
      const { data, error } = await db
        .from("attempts")
        .update({ session_no: from + 1 })
        .eq("id", attemptId)
        .eq("session_no", from)
        .select("id");
      if (error) throw new Error(`session_no update failed: ${error.message}`);
      return data.length === 1;
    },

    async changeStatus(attemptId, from, to) {
      const { data, error } = await db.rpc("change_attempt_status", {
        p_attempt_id: attemptId,
        p_from: from,
        p_to: to,
        p_actor: "student",
      });
      if (error) throw new Error(`change_attempt_status failed: ${error.message}`);
      return data === true;
    },
  };
}
