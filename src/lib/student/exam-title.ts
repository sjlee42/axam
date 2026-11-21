import "server-only";

import { createAdminClient } from "../supabase/admin";
import { must } from "../supabase/must";
import { requireStudentSession, StudentSessionError } from "./session";

// 지금 응시 쿠키가 가리키는 시험의 제목. 학생 시험 화면을 LMS 틀로 감쌀지 정할 때만 쓴다 (lib/lms/student-exam-frame.ts).
// 어느 시험인지는 쿠키 세션에서만 꺼낸다 (서버 규칙 1). 세션이 없거나 끊겼으면 null: 화면(page)이 따로 안내한다.

export async function readEnteredExamTitle(): Promise<string | null> {
  let examId: number;
  try {
    examId = (await requireStudentSession()).examId;
  } catch (e) {
    if (e instanceof StudentSessionError) return null;
    throw e;
  }
  const row = must(await createAdminClient().from("exams").select("title").eq("id", examId).maybeSingle());
  return row?.title ?? null;
}
