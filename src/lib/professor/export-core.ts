// 점수 CSV (구현순서 C-5 7, FRD 9절 "점수 CSV 내보내기"). next/*·server-only에 기대지 않는다. 읽기는 read.ts.
//
// - 한 줄에 응시 하나, 학생 목록과 같은 순서(가명 순).
// - 학번·이름은 채점 완료 뒤에만 넣는다 (FRD 11절). 그 전에는 가명만 있다. 실명표는 서버가 읽어 identities로 넘긴다.
// - 소문항마다 지금 점수(가장 최근 줄)만. 이전 값은 답안지의 이력에 있다. 점수가 다 들어간 응시만 합계를 낸다.
// - 나눠 채점 비교·판단 변화 분석에 쓰도록 하이라이트 배정과 확신 전·후도 함께 적는다 (PRD 8절).
import { toCsv } from "../csv";
import type { Database } from "../supabase/database.types";
import { sumPoints } from "./sheet-core";

type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

export type ExportSource = {
  /** 문항·소문항 순서대로. */
  subquestions: { subquestionId: number; questionPosition: number; position: number }[];
  attempts: {
    attemptId: number;
    pseudonym: string;
    status: AttemptStatus;
    statusLabel: string;
    highlightsOn: boolean | null;
    confidence: { before: number | null; after: number | null };
    /** 소문항 번호 → 지금 점수. 답안 칸이 없거나 점수가 없으면 빠진다. */
    scores: Map<number, number>;
  }[];
};

/** identities: 응시 번호 → 학번·이름. null이면 학번·이름 칸이 없다 (채점 완료 전). */
export function scoresCsv(source: ExportSource, identities: Map<number, { studentNo: string; name: string }> | null = null): string {
  const subs = source.subquestions;
  const idHeader = identities ? ["학번", "이름"] : [];
  const header = ["가명", ...idHeader, "응시 상태", "하이라이트", "확신 전", "확신 후", ...subs.map((s) => `${s.questionPosition}-${s.position} 점수`), "합계"];
  const rows = source.attempts.map((a) => {
    const points = subs.map((s) => a.scores.get(s.subquestionId) ?? null);
    const total = subs.length > 0 && points.every((p) => p !== null) ? sumPoints(points as number[]) : null;
    const highlight = a.highlightsOn === null ? "" : a.highlightsOn ? "켬" : "끔";
    const who = identities?.get(a.attemptId);
    const idCells = identities ? [who?.studentNo ?? "", who?.name ?? ""] : [];
    return [a.pseudonym, ...idCells, a.statusLabel, highlight, a.confidence.before, a.confidence.after, ...points, total];
  });
  return toCsv([header, ...rows]);
}
