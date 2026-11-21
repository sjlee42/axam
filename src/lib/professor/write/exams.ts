import "server-only";

import { isExamDeleteNotFound, isExamHasAttemptRecords } from "../../db-errors";
import { createAdminClient } from "../../supabase/admin";
import { passwordBelongsTo } from "../../supabase/password-check";
import { deleteExamCore, type DeleteExamResult, type ExamDeleteRepo } from "../exam-delete-core";
import { MATERIALS_BUCKET } from "../materials-core";
import { requireProfessor, type Professor } from "../read/auth";
import { findVisibleExam } from "./shared";
import { STORAGE_LIST_LIMIT } from "./materials";

// 시험 지우기 (exam-delete-core). 쓰기 순서는 shared.ts 머리말: 교수 확인 → 교수의 로그인 정보로 보이는지 → 비밀번호 → 서버 열쇠로 지우기.

export async function deleteExam(input: { examId: unknown; password: unknown }): Promise<DeleteExamResult> {
  return deleteExamCore(input, examDeleteRepo(await requireProfessor()));
}

function examDeleteRepo(professor: Professor): ExamDeleteRepo {
  const admin = createAdminClient();
  return {
    findExam: (examId) => findVisibleExam(professor.client, examId),
    async passwordMatches(password) {
      const { data, error } = await professor.client.auth.getClaims();
      const email = data?.claims?.email;
      if (error || typeof email !== "string" || email.length === 0) throw new Error("deleteExam: login email is not available");
      return passwordBelongsTo(professor.professorId, email, password);
    },
    async deleteExam(examId) {
      const { error } = await admin.rpc("delete_exam", { p_exam_id: examId, p_professor_id: professor.professorId });
      if (!error) return "deleted";
      if (isExamHasAttemptRecords(error)) return "has_attempts";
      if (isExamDeleteNotFound(error)) return "not_found";
      throw new Error(error.message);
    },
    removeFiles: (examId) => removeExamFiles(admin, examId),
  };
}

/**
 * 근거 자료 폴더(exams/{examId}/)의 파일을 모두 지운다. 등록 전에 올리다 만 파일도 함께.
 * 시험 줄은 이미 지웠으므로 실패해도 결과는 그대로 성공이다: 남은 파일은 어디서도 가리키지 않는다. 서버 기록에만 남긴다.
 */
async function removeExamFiles(admin: ReturnType<typeof createAdminClient>, examId: number): Promise<void> {
  const folder = `exams/${examId}`;
  const bucket = admin.storage.from(MATERIALS_BUCKET);
  for (;;) {
    const { data, error } = await bucket.list(folder, { limit: STORAGE_LIST_LIMIT });
    if (error) {
      console.error("deleteExam: list material files failed", examId, error.message);
      return;
    }
    if (data.length === 0) return;
    const { error: removeError } = await bucket.remove(data.map((f) => `${folder}/${f.name}`));
    if (removeError) {
      console.error("deleteExam: remove material files failed", examId, removeError.message);
      return;
    }
    if (data.length < STORAGE_LIST_LIMIT) return;
  }
}
