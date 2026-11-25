// 소문항 순서대로 풀기 (exams.sequential_subquestions, 마이그레이션 subquestion_order). 순수 파일이다.
//
// 켠 시험에서는 소문항이 시험 순서(문항 순 → 소문항 순)대로 하나씩 열린다. 학생이 [이 소문항 내기]로 칸을 잠그면 다음이 열린다.
// "지금 열린 소문항"은 DB 함수 current_subquestion 하나가 정한다 (저장·AI 대화 줄 트리거도 같은 함수를 쓴다).
// 서버는 그 값을 받아 여기서 판단만 한다: 순서를 따로 세면 한쪽만 고쳐진다.

/** 응시 하나의 순서 상태. 꺼진 시험이면 sequential이 false다. currentSubquestionId는 다 냈으면 null. */
export type SequenceGate = { sequential: boolean; currentSubquestionId: number | null };

/** 순서대로 풀기가 꺼진 시험의 상태: 모든 소문항이 열려 있다. */
export const NOT_SEQUENTIAL: SequenceGate = { sequential: false, currentSubquestionId: null };

/** 그 소문항에 답안을 쓰거나 시험 AI에 물을 수 있는가. 꺼진 시험은 늘 된다. 켠 시험은 지금 열린 소문항만. */
export const isOpenForWriting = (gate: SequenceGate, subquestionId: number): boolean =>
  !gate.sequential || gate.currentSubquestionId === subquestionId;

/**
 * 학생 화면의 소문항 상태. open: 쓰는 중, submitted: 내서 읽기만, upcoming: 아직 안 열림(지시문도 보내지 않는다).
 * 꺼진 시험은 모두 open이다.
 */
export type SubquestionState = "open" | "submitted" | "upcoming";

export function subquestionState(gate: SequenceGate, subquestionId: number, locked: boolean): SubquestionState {
  if (!gate.sequential) return "open";
  if (locked) return "submitted";
  return gate.currentSubquestionId === subquestionId ? "open" : "upcoming";
}

/** [이 소문항 내기]의 DB 결과 (submit_subquestion). last면 남은 소문항이 없어 서버가 이어서 제출한다. */
export type LockOutcome = "locked" | "last" | "already";
