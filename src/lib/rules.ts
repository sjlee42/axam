// 시간 규칙: DB 마이그레이션(20261119064046_deadline_and_logs.sql, 확인 질문 회차는 20261125072417_followup_rounds.sql)과
// 같은 값을 쓴다. 한쪽을 바꾸면 다른 쪽도 바꾼다.
// 순수 함수만 둔다 (server-only·next/*·"@/" 경로 금지). scripts/가 Node로 직접 불러 쓴다.

/** 마감 뒤 늦게 도착한 마지막 자동 저장을 받아 주는 여유 (DB도 같은 값으로 막는다). */
export const DEADLINE_GRACE_SECONDS = 15;

/** 확인 질문 회차 수. 시험 전체에 3회, 모든 학생이 같다 (충분히 답해도 일찍 끝내지 않는다). */
export const FOLLOWUP_ROUNDS = 3;

/** 확인 질문 한 회차의 답하는 시간 (합계 FOLLOWUP_ROUNDS × 이 값 = 15분). 질문을 만드는 동안은 넣지 않는다. 시간 연장은 붙지 않는다. */
export const FOLLOWUP_ROUND_MINUTES = 5;

/**
 * 예전 확인 질문(11.25 전, 답안 칸마다 1개)의 답하는 시간. 예전 응시의 기록을 읽을 때와 예전 지시문(followup-v1·verdict-v1) 글에만 쓴다.
 * 새 응시는 회차 구조다. DB도 회차 없는 확인 답 줄에는 이 값으로 막는다.
 */
export const LEGACY_FOLLOWUP_MINUTES = 10;

/** 시험 AI 한 번의 시간 제한 (30초). 넘으면 실패로 처리한다. */
export const AI_TIMEOUT_MS = 30_000;

/**
 * 확인 질문 한 회차를 만드는 한 번의 시간 제한. 시험 전체의 소문항·답안·AI 대화를 한 번에 읽어 30초보다 길게 둔다.
 * 확인 질문 준비 경로(app/exam/followup/route.ts)의 maxDuration(60초) 안에 문장 나누기·DB 쓰기와 함께 끝나야 한다.
 * 넘으면 그 회차는 공통 질문으로 낸다. 질문을 만드는 동안은 회차의 5분에 넣지 않는다.
 */
export const FOLLOWUP_ROUND_TIMEOUT_MS = 45_000;

/**
 * 시험 AI 질문 하나가 답안 칸을 잡고 있는 최대 시간 (초). 같은 칸의 질문은 한 번에 하나만 Claude를 부른다 (보안 점검 1번).
 * /exam/ask의 maxDuration(60초)과 같게 둔다: 함수가 이보다 오래 살 수 없으니, 놓지 못하고 죽어도 임대가 끝나기 전에 겹치지 않는다.
 */
export const AI_ASK_LEASE_SECONDS = 60;

/**
 * 답안 칸 하나의 시험 AI 대화 수 상한 = 질문 횟수 한도 × 이 값. 거절·장애도 센다.
 * 질문 횟수는 답을 받은 질문만 세므로, 거절될 질문을 끝없이 보내 비용과 앞선 대화 길이를 늘리는 것을 따로 막는다.
 */
export const AI_TURNS_PER_QUESTION = 3;

export function maxAiTurns(aiQuestionLimit: number): number {
  return aiQuestionLimit * AI_TURNS_PER_QUESTION;
}

/**
 * 강의자료 PDF 변환. 변환 경로(prof/exams/[examId]/materials/[materialId]/convert) 한 번이
 * CONVERT_ROUND_MS 안에서 4쪽 묶음(exam-ai/transcribe TRANSCRIBE_BATCH_PAGES)을 CONVERT_CONCURRENCY개씩 동시에 옮긴다.
 * 묶음 하나의 시간 제한은 시험 AI(30초)와 따로 둔다: 4쪽을 쪽마다 마크다운으로 다 쓰는 데 걸리는 시간이다.
 * 120초는 재기 전의 값이다 (6d의 Opus 4쪽 실측을 보고 맞춘다). 남은 시간이 이보다 적으면 새 묶음을 시작하지 않으므로
 * 한 번 부른 경로는 길어야 CONVERT_ROUND_MS + DB 시간 안에 끝난다: 240초 < maxDuration 300초.
 * 임대는 경로의 maxDuration과 같게 둔다: 함수가 이보다 오래 살 수 없으니, 놓지 못하고 죽어도 임대가 끝나기 전에 겹치지 않는다.
 */
export const CONVERT_CONCURRENCY = 4;
export const CONVERT_ROUND_MS = 240_000;
export const CONVERT_BATCH_TIMEOUT_MS = 120_000;
export const CONVERT_LEASE_SECONDS = 300;

/**
 * 개념어 대응표 뽑기 한 번의 시간 제한. 강의자료 글자 전체를 읽고 표 전체를 쓰느라 30초를 넘는다 (PDF로 줄 때의 견본 41~91초).
 * 시험 중이 아니라 [번역 만들기](준비 완료) 때 한 번 도는 일이라 이것만 길게 둔다. 그 뒤 문항 번역(30초)까지
 * 설정 화면의 서버 액션 한도(setup/page.tsx maxDuration 300초, Vercel Hobby 최대) 안에 끝나야 한다: 240 + 30 < 300.
 */
export const GLOSSARY_TIMEOUT_MS = 240_000;

/** 시간 연장 합 (초). 음수 줄로 바로잡은 연장도 합에 들어간다. */
export function extensionTotalSeconds(extensionSeconds: readonly number[]): number {
  return extensionSeconds.reduce((sum, s) => sum + s, 0);
}

/** 응시 마감 = 시작 시각 + 시험 시간 + 시간 연장 합. */
export function attemptDeadline(startedAt: Date, durationMinutes: number, extensionSeconds: readonly number[]): Date {
  return new Date(startedAt.getTime() + durationMinutes * 60_000 + extensionTotalSeconds(extensionSeconds) * 1000);
}

/** 확인 질문 회차 마감 = 그 회차 질문이 들어간 시각(followup_rounds.created_at) + 5분. */
export function followupRoundDeadline(roundCreatedAt: Date): Date {
  return new Date(roundCreatedAt.getTime() + FOLLOWUP_ROUND_MINUTES * 60_000);
}

/**
 * 마감을 넘겼는지. 답안 자동 저장은 여유를 주고(graceSeconds = DEADLINE_GRACE_SECONDS),
 * 늦게 온 시험 AI 응답은 여유 없이(graceSeconds = 0) 거른다.
 */
export function isPastDeadline(now: Date, deadline: Date | null, graceSeconds: number): boolean {
  if (deadline === null) return true;
  return now.getTime() > deadline.getTime() + graceSeconds * 1000;
}

/** 화면에 보여 줄 남은 초 (서버 시각 기준, 올림, 0 아래로 내려가지 않음). 여유 15초는 보여 주지 않는다. */
export function remainingSeconds(now: Date, deadline: Date | null): number | null {
  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / 1000));
}
