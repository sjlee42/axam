import "server-only";

import { isSequentialFixed } from "../../db-errors";
import { createAdminClient } from "../../supabase/admin";
import { setExamSequentialCore, type SetExamSequentialResult } from "../exam-sequential-core";
import { requireProfessor } from "../read/auth";
import { findVisibleExam } from "./shared";

// 소문항 순서대로 풀기 켬/끔 (exam-sequential-core). 보이는지는 교수의 로그인 정보로, 쓰기는 서버 열쇠로 (shared.ts 머리말).

/** 순서대로 풀기 저장. 응시를 연 뒤면 잠금 (DB 트리거 guard_exam_sequential도 막는다). */
export async function setExamSequential(input: { examId: unknown; on: unknown }): Promise<SetExamSequentialResult> {
  const professor = await requireProfessor();
  return setExamSequentialCore(input, {
    findExam: (examId) => findVisibleExam(professor.client, examId),
    async save(examId, on) {
      const { error } = await createAdminClient().from("exams").update({ sequential_subquestions: on }).eq("id", examId);
      if (error && isSequentialFixed(error)) return "locked";
      if (error) throw error;
      return "ok";
    },
  });
}
