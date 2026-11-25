// DB 예외 판별: 마이그레이션의 트리거·함수가 내는 예외 글과 SQLSTATE를 한곳에 모은다.
// 문구를 바꾸는 마이그레이션을 쓰면 여기도 고친다. 순수 파일이다 (server-only·next/*·"@/" 경로 금지).

/** PostgrestError에서 보는 두 칸. */
export type DbError = { code?: string; message: string };

// ── SQLSTATE ──

/** 유일 규칙 위반 (Postgres 기본 SQLSTATE). */
const UNIQUE_VIOLATION = "23505";
export const isUniqueViolation = (e: DbError) => e.code === UNIQUE_VIOLATION;

/** 시험ID가 이미 쓰임 (exam_code_entry: exams_exam_code_key). */
export const isExamCodeTaken = (e: DbError) => isUniqueViolation(e) && e.message.includes("exams_exam_code_key");
/** 같은 시험에 같은 학번 (exam_code_entry: attempt_identities_exam_student_key). */
export const isStudentTaken = (e: DbError) => isUniqueViolation(e) && e.message.includes("attempt_identities_exam_student_key");
/** 같은 시험에 같은 가명 (init_schema: attempts unique(exam_id, pseudonym)). */
export const isPseudonymTaken = (e: DbError) => isUniqueViolation(e) && e.message.includes("attempts_exam_id_pseudonym_key");

/** time_extensions_check 트리거의 거절 (time_extension_guard). */
export const isTimeExtensionRefused = (e: DbError) => e.code === "AX001";
/** begin_ai_ask: 같은 칸의 다른 질문이 진행 중 (ai_ask_lease). */
export const isAiAskBusy = (e: DbError) => e.code === "AX002";
/** begin_ai_ask: 대화 수 상한 (ai_ask_lease). */
export const isAiTurnLimit = (e: DbError) => e.code === "AX003";
/** delete_exam: 응시 기록이 있는 시험은 지우지 않는다 (delete_exam). */
export const isExamHasAttemptRecords = (e: DbError) => e.code === "AX004";
/** guard_exam: 응시 줄이 있는 시험을 준비 완료 이하로 되돌리려 함 (exam_status_back). */
export const isExamHasAttempts = (e: DbError) => e.code === "AX005";
/** guard_exam: 점수·하이라이트 배정이 있는 시험을 응시 중으로 되돌리려 함 (exam_status_back). */
export const isGradingStarted = (e: DbError) => e.code === "AX006";
/** 순서대로 풀기 시험에서 잠긴 소문항·아직 열리지 않은 소문항에 쓰기 (subquestion_order). */
export const isSubquestionClosed = (e: DbError) => e.code === "AX007";
/** delete_exam: 교수의 시험이 아니거나 없는 시험 (delete_exam). */
export const isExamDeleteNotFound = (e: DbError) => /delete_exam: exam \d+ not found/.test(e.message);

// ── 예외 글 ──

/** check_attempt_stage: 소문항 AI 질문 횟수 초과 (deadline_and_logs). */
export const isAiQuestionLimitReached = (e: DbError) => e.message.includes("ai question limit reached");
/** check_attempt_stage: 마감 지남 (deadline_and_logs). */
export const isPastDeadline = (e: DbError) => e.message.includes("past deadline");
/** check_attempt_stage·check_score_stage·check_followup_question_stage: 지금 단계에서 못 쓰는 줄. */
export const isWrongStage = (e: DbError) => e.message.includes("wrong stage");
/** check_away_event: 소문항이 그 시험 것이 아니거나, 응시마다 500줄을 넘음 (away_events). 단계가 틀리면 isWrongStage. */
export const isAwayEventRefused = (e: DbError) => e.message.includes("away event limit") || (e.message.includes("invalid input: subquestion") && e.message.includes("is not in exam"));
/** check_followup_question_stage: 확인 질문을 넣을 때가 아님 (codes_and_grading_rules). */
export const isFollowupQuestionRefused = (e: DbError) => e.message.includes("followup question is not allowed");
/** check_score_stage(scores_stage): 점수를 넣을 때가 아님 (codes_and_grading_rules). */
export const isScoreRefused = (e: DbError) => e.message.includes("score is not allowed");
/** guard_exam_code: 준비 완료 뒤 시험ID 바꾸기 (exam_code_entry). */
export const isExamCodeFixed = (e: DbError) => e.message.includes("exam_code is fixed");
/** guard_exam_languages: 응시를 연 뒤 응시 언어를 바꾸려 함 (exam_languages). */
export const isForeignLanguagesFixed = (e: DbError) => e.message.includes("foreign_languages is fixed");
/** guard_exam_sequential: 응시를 연 뒤 "소문항 순서대로 풀기"를 바꾸려 함 (subquestion_order). */
export const isSequentialFixed = (e: DbError) => e.message.includes("sequential_subquestions is fixed");
/** lock_exam_content: 준비 완료 뒤 시험 내용 쓰기 (init_schema). */
export const isContentLocked = (e: DbError) => e.message.includes("exam content is locked");

/** change_exam_status가 글자 없는 자료 때문에 막을 때 예외 글에 넣는 낱말 (material_text). */
export const MATERIALS_NOT_CONVERTED = "materials_not_converted";
export const isMaterialsNotConverted = (e: DbError) => e.message.includes(MATERIALS_NOT_CONVERTED);

// save_exam_setup의 예외 글 (exam_setup, rubric_ai_suggested). 뒤의 것은 lock_exam_content.
export const SETUP_LOCKED = /content is locked|bundles are locked|exam content is locked/;
export const SETUP_STALE = /is not in exam|is not under/;
export const SETUP_LEAK_CHECKED = /leak checks/;
export const SETUP_NOT_FOUND = /not found/;
