// 확인 질문 회차 표(followup_rounds·followup_round_submits)를 읽고 쓰는 작은 함수들 (서버 열쇠 클라이언트).
// 확인 질문 준비(followup-repo.ts), 제출(exam-repo.ts createSubmitRepo), 학생 화면(exam-repo.ts loadExamContent)이 같이 쓴다.
// 마이그레이션 20261125072417_followup_rounds.sql.
import type { SupabaseClient } from "@supabase/supabase-js";

import { isUniqueViolation, isWrongStage } from "../db-errors";
import type { FollowupKind } from "../db-enums";
import { latestByKey } from "../latest";
import type { Database } from "../supabase/database.types";

type Db = SupabaseClient<Database>;

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

export type DbRound = {
  id: number;
  round: number;
  answerId: number;
  sentenceId: number | null;
  sampleId: number | null;
  kind: FollowupKind;
  body: string;
  createdAt: Date;
  submitted: boolean;
};

/** 이 응시의 회차 (회차 순)와 낸 표시. 예전 응시면 빈 배열. */
export async function readRounds(db: Db, attemptId: number): Promise<DbRound[]> {
  const { data, error } = await db
    .from("followup_rounds")
    .select("id, round, answer_id, sentence_id, sample_id, kind, body, created_at, followup_round_submits (round_id)")
    .eq("attempt_id", attemptId)
    .order("round");
  if (error) fail("followup_rounds lookup", error);
  return data.map((r) => ({
    id: r.id,
    round: r.round,
    answerId: r.answer_id,
    sentenceId: r.sentence_id,
    sampleId: r.sample_id,
    kind: r.kind,
    body: r.body,
    createdAt: new Date(r.created_at),
    submitted: r.followup_round_submits !== null,
  }));
}

/** 회차마다 가장 최근 확인 답 글 (회차 줄 id → 글). 답이 없는 회차는 빠진다. */
export async function latestRoundReplies(db: Db, roundIds: readonly number[]): Promise<Map<number, string>> {
  if (roundIds.length === 0) return new Map();
  const { data, error } = await db.from("answer_revisions").select("id, followup_round_id, body").in("followup_round_id", [...roundIds]);
  if (error) fail("answer_revisions lookup", error);
  const latest = latestByKey(
    data.filter((r) => r.followup_round_id !== null),
    (r) => r.followup_round_id!,
  );
  return new Map([...latest.entries()].map(([id, r]) => [id, r.body]));
}

/** 회차를 낸다. 이미 냈으면 "duplicate", 확인 질문 중이 아니면 "wrong_stage" (DB 규칙 followup_round_submits_stage). */
export async function submitRoundRow(db: Db, roundId: number): Promise<"ok" | "duplicate" | "wrong_stage"> {
  const { error } = await db.from("followup_round_submits").insert({ round_id: roundId });
  if (!error) return "ok";
  if (isUniqueViolation(error)) return "duplicate";
  if (isWrongStage(error)) return "wrong_stage";
  fail("followup_round_submits insert", error);
}
