// 교수용 답안지 모양 만들기. next/*·server-only에 기대지 않는다. DB 읽기는 read/answer-sheet.ts.
import type { AttemptStatus } from "../db-enums";

export type SheetSource = {
  questions: {
    id: number;
    position: number;
    passage: string;
    subquestions: {
      id: number;
      position: number;
      prompt: string;
      charLimit: number;
      rubric: { id: number; position: number; name: string; description: string; points: number }[];
    }[];
  }[];
  /**
   * 소문항 번호 → 그 응시의 답안 칸. body는 제출한 글(확인 답변 말고 가장 최근 줄), 없으면 "". scores는 쌓인 순서.
   * lockedAt: 소문항 순서대로 풀기에서 [이 소문항 내기]를 누른 시각 (answer_locks). 내지 않았거나 꺼진 시험이면 null.
   */
  answers: Map<number, { answerId: number; body: string; lockedAt: string | null; scores: { id: number; points: number; memo: string | null; createdAt: string }[] }>;
};

export type SheetScore = { id: number; points: number; memo: string | null; createdAt: string };

/** 채점 기준 배점의 합 (소수 한 자리로 맞춘다: 0.7 + 0.1이 0.7999…가 되지 않게). 화면과 서버가 같이 쓴다. */
export const sumPoints = (points: readonly number[]) => Math.round(points.reduce((sum, p) => sum + p, 0) * 10) / 10;

export type SheetSubquestion = {
  subquestionId: number;
  position: number;
  prompt: string;
  charLimit: number;
  overLimit: boolean;
  maxPoints: number;
  rubric: { name: string; description: string; points: number }[];
  /** 답안 칸이 없으면 null. current는 지금 점수(가장 최근 줄), history는 그 앞 줄들(오래된 것부터). */
  answer: { answerId: number; body: string; lockedAt: string | null; current: SheetScore | null; history: SheetScore[] } | null;
};

export type SheetQuestion = { position: number; passage: string; subquestions: SheetSubquestion[] };

const byPosition = (a: { position: number; id: number }, b: { position: number; id: number }) => a.position - b.position || a.id - b.id;

export function buildSheetQuestions(source: SheetSource): SheetQuestion[] {
  return [...source.questions].sort(byPosition).map((q) => ({
    position: q.position,
    passage: q.passage,
    subquestions: [...q.subquestions].sort(byPosition).map((s): SheetSubquestion => {
      const rubric = [...s.rubric].sort(byPosition);
      const a = source.answers.get(s.id);
      const scores = a ? [...a.scores].sort((x, y) => x.id - y.id).map(({ id, points, memo, createdAt }) => ({ id, points, memo, createdAt })) : [];
      return {
        subquestionId: s.id,
        position: s.position,
        prompt: s.prompt,
        charLimit: s.charLimit,
        overLimit: a ? [...a.body].length > s.charLimit : false,
        maxPoints: sumPoints(rubric.map((r) => r.points)),
        rubric: rubric.map(({ name, description, points }) => ({ name, description, points })),
        answer: a ? { answerId: a.answerId, body: a.body, lockedAt: a.lockedAt, current: scores.at(-1) ?? null, history: scores.slice(0, -1) } : null,
      };
    }),
  }));
}

/**
 * 교수 화면의 시각 표기: 응시 시작(attempts.started_at)부터 지난 분, 내림. 시작 전 시각이면 0.
 * 시작 시각이 없으면(시작 안 한 응시) null. 시계 시각은 title로만 보인다.
 */
export function minutesSinceStart(startedAt: string | null, at: string): number | null {
  if (!startedAt) return null;
  const ms = Date.parse(at) - Date.parse(startedAt);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor(ms / 60_000));
}

/** 응시 한 줄의 채점 진행: 답안 칸 수와 점수가 한 줄이라도 있는 칸 수. */
export type ScoreProgress = { attemptId: number; status: AttemptStatus; answers: number; scored: number };

/** 미채점 응시: 응시가 완료이고 점수 받은 칸이 답안 칸보다 적다 (status-core의 [채점 완료] 막기와 같은 정의). 답안 칸이 없는 응시는 아니다. */
export const needsScore = (r: Pick<ScoreProgress, "status" | "answers" | "scored">): boolean => r.status === "completed" && r.scored < r.answers;

/** 학생 목록 순서(가명 순)에서 처음 만나는 미채점 응시. 없으면 null. */
export function firstUnscored(rows: readonly ScoreProgress[]): number | null {
  return rows.find(needsScore)?.attemptId ?? null;
}

export type SheetNeighbors = {
  prev: number | null;
  next: number | null;
  /** 이 응시의 자리 (1부터). 목록에 없으면 0. */
  index: number;
  total: number;
  /** 이 응시 뒤에서 처음 만나는 미채점 응시. 끝까지 없으면 처음부터 다시 찾는다. 이 응시는 빼고, 없으면 null. */
  nextUnscored: number | null;
  /** 미채점 응시 수 (이 응시가 미채점이면 이 응시도 센다). */
  unscoredLeft: number;
};

/** 답안지 사이 이동 (가명 순으로 놓은 rows에서): 앞뒤 응시와 다음 미채점 응시. */
export function sheetNeighbors(rows: readonly ScoreProgress[], attemptId: number): SheetNeighbors {
  const i = rows.findIndex((r) => r.attemptId === attemptId);
  const order = i < 0 ? rows : [...rows.slice(i + 1), ...rows.slice(0, i)];
  return {
    prev: i > 0 ? rows[i - 1].attemptId : null,
    next: i >= 0 && i < rows.length - 1 ? rows[i + 1].attemptId : null,
    index: i + 1,
    total: rows.length,
    nextUnscored: order.find((r) => r.attemptId !== attemptId && needsScore(r))?.attemptId ?? null,
    unscoredLeft: rows.filter(needsScore).length,
  };
}
