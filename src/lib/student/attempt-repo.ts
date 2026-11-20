// session-core의 AttemptRepo를 Supabase(서버 열쇠 클라이언트)로 채운 것.
// 클라이언트는 받아서 쓴다: 앱은 session.ts가 createAdminClient()를, 확인 스크립트는 자기 클라이언트를 넘긴다.
// 학생 화면용 코드가 읽는 표만 읽는다 (서버 규칙 2): attempts, exams, time_extensions.
// 입장 확인만 실명 대응표(attempt_identities)를 읽고 쓴다: 그 학번의 응시 번호와 적힌 이름. 학생 화면으로는 보내지 않는다.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../supabase/database.types";
import type { AttemptRecord, AttemptRepo } from "./session-core";

type Db = SupabaseClient<Database>;

const SELECT =
  "id, exam_id, pseudonym, status, session_no, language, started_at, followup_started_at, " +
  "exams!inner (status, duration_minutes), time_extensions (seconds)";

type Row = {
  id: number;
  exam_id: number;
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
  return {
    async findExamByCode(examCode) {
      // 시험ID는 글자·숫자·'-'만 오므로(parseExamCode) ilike가 대소문자만 무시한 같음 비교가 된다.
      const { data, error } = await db.from("exams").select("id, status").ilike("exam_code", examCode).maybeSingle();
      if (error) throw new Error(`exams lookup failed: ${error.message}`);
      return data;
    },

    async findByStudent(examId, studentNo) {
      const { data, error } = await db.from("attempt_identities").select("attempt_id, name").eq("exam_id", examId).eq("student_no", studentNo).maybeSingle();
      if (error) throw new Error(`attempt_identities lookup failed: ${error.message}`);
      return data ? { attemptId: data.attempt_id, name: data.name } : null;
    },

    async createAttempt({ examId, pseudonym, studentNo, name }) {
      const { data, error } = await db.rpc("create_attempt", { p_exam_id: examId, p_pseudonym: pseudonym, p_student_no: studentNo, p_name: name });
      if (error) {
        if (error.code === "23505" && error.message.includes("attempt_identities_exam_student_key")) return { ok: false, reason: "student_taken" };
        if (error.code === "23505" && error.message.includes("attempts_exam_id_pseudonym_key")) return { ok: false, reason: "pseudonym_taken" };
        throw new Error(`create_attempt failed: ${error.message}`);
      }
      // 응시 중이 아니면 함수가 null을 돌려준다 (생성된 타입은 number지만 실제로는 null이 온다)
      return typeof data === "number" ? { ok: true, attemptId: data } : { ok: false, reason: "closed" };
    },

    async findById(attemptId) {
      const { data, error } = await db.from("attempts").select(SELECT).eq("id", attemptId).maybeSingle();
      if (error) throw new Error(`attempts lookup failed: ${error.message}`);
      return data ? toRecord(data as unknown as Row) : null;
    },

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
