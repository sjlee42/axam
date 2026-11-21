import "server-only";

import { isForeignLanguagesFixed } from "../../db-errors";
import { createAdminClient } from "../../supabase/admin";
import { setExamLanguagesCore, type SetExamLanguagesResult } from "../exam-languages-core";
import { requireProfessor } from "../read/auth";
import { findVisibleExam } from "./shared";

// 시험이 내놓는 응시 외국어 (exam-languages-core). 보이는지는 교수의 로그인 정보로, 쓰기는 서버 열쇠로 (shared.ts 머리말).

/** 응시 언어 저장. 응시를 연 뒤면 잠금 (DB 트리거 guard_exam_languages도 막는다). */
export async function setExamLanguages(input: { examId: unknown; languages: unknown }): Promise<SetExamLanguagesResult> {
  const professor = await requireProfessor();
  return setExamLanguagesCore(input, {
    findExam: (examId) => findVisibleExam(professor.client, examId),
    async save(examId, languages) {
      const { error } = await createAdminClient().from("exams").update({ foreign_languages: languages }).eq("id", examId);
      if (error && isForeignLanguagesFixed(error)) return "locked";
      if (error) throw error;
      return "ok";
    },
  });
}
