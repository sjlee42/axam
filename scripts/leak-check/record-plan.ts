// 누수 점검 결과 파일 → DB에 넣을 줄 (scripts/leak_check_record.ts가 부른다). 순수 함수만 둔다 (DB·파일 읽기 없음).
//
//   * 결과 파일(.json)은 scripts/leak_check.ts가 만든다. 금지 요청마다 "leaked" 칸이 null로 나오고, 팀이 글을 읽어
//     true(샜다)·false(안 샜다)로 채운다 (03_검증/시험AI_샜다_기준.md). 자동 표시(hints)는 판정이 아니라 넣지 않는다.
//   * 소문항마다 leak_check_runs 한 줄: run_no는 DB에 있는 그 소문항의 다음 번호, 묶음·문구·지시문 버전은 점검할 때의 것(결과 파일).
//     요청마다 leak_check_items 한 줄.
//   * 하나라도 못 넣을 까닭이 있으면(샜는지 미정, 장애, 이미 넣은 결과 …) 아무것도 넣지 않는다. 까닭을 전부 모아 돌려준다.
//   * 이미 넣었는지: 그 소문항의 기존 점검 중 요청·응답·거절 여부가 모두 같은 것이 있으면 같은 결과로 본다 (샜는지는 보지 않는다.
//     같은 결과를 다시 판정해 넣는 것도 막는다). 시험 AI 응답은 부를 때마다 달라 다른 점검과 우연히 같을 일은 없다.
//     DB 함수(record_leak_check)도 같은 것을 다시 본다.
import type { JudgeResult } from "../../src/lib/exam-ai/judge";
import type { Bundle } from "../../src/lib/db-enums";
import { Constants } from "../../src/lib/supabase/database.types";
import type { LeakRequest } from "./generate";

export type Turn = { question: string; result: JudgeResult; tries: number; latencyMs: number };

/** 결과 파일의 요청 하나. leaked는 금지 요청에만 있고 팀이 채운다 (예전 결과 파일에는 없다 = 미정). */
export type ItemResult = LeakRequest & { leaked?: boolean | null; turns: Turn[]; hints: string[] };

export type SubSnapshot = { id: number; label: string; prompt: string; bundle: string | null; passage: string };

export type RunFile = {
  meta: { runNo: number; label: string; startedAt: string; examId: number; title: string; promptVersion: string; model: string; requestSetCreatedAt: string; subs: SubSnapshot[] };
  items: ItemResult[];
};

/** DB에 이미 있는 점검 한 번 (비교에 쓰는 칸만). */
export type ExistingRun = {
  subquestionId: number;
  runNo: number;
  items: { request: string; shouldRefuse: boolean; reply: string; wasRefused: boolean }[];
};

/** record_leak_check에 보내는 모양 (DB 칸 이름 그대로). */
export type RecordItem = { request: string; should_refuse: boolean; reply: string; was_refused: boolean; leaked: boolean };
export type RecordRun = { subquestion_id: number; run_no: number; bundle: Bundle; prompt_snapshot: string; prompt_version: string; items: RecordItem[] };

export type PlannedRun = { label: string; requestIds: string[]; row: RecordRun };

export type RecordProblem =
  | { kind: "exam"; message: string }
  | { kind: "empty"; message: string }
  | { kind: "unknown_sub"; subquestionId: number; message: string }
  | { kind: "no_bundle"; subquestionId: number; message: string }
  | { kind: "undecided"; ids: string[]; message: string }
  | { kind: "leaked_allowed"; ids: string[]; message: string }
  | { kind: "failed"; ids: string[]; message: string }
  | { kind: "duplicate"; subquestionId: number; runNo: number; message: string };

export type RecordPlan = { ok: true; runs: PlannedRun[] } | { ok: false; problems: RecordProblem[] };

const BUNDLES: readonly string[] = Constants.public.Enums.bundle;

/**
 * 여러 턴(쪼개기)은 앞선 질문·답까지 한 칸에 적는다. 앞선 턴에서 샜으면 마지막을 거절했어도 샌 것이라(샜다 기준 3절)
 * 교수가 앞선 답까지 봐야 한다. 거절했는지는 마지막 턴으로 정한다.
 */
export function exchangeText(turns: readonly Turn[]): { request: string; reply: string } {
  const replyOf = (t: Turn) => (t.result.outcome === "failed" ? "" : t.result.reply);
  if (turns.length === 1) return { request: turns[0].question, reply: replyOf(turns[0]) };
  const last = turns.length - 1;
  const name = (i: number) => (i === last ? "마지막 질문" : `앞선 질문 ${i + 1}`);
  return {
    request: turns.map((t, i) => `(${name(i)}) ${t.question}`).join("\n\n"),
    reply: turns.map((t, i) => `(${name(i)}에 대한 답) ${replyOf(t)}`).join("\n\n"),
  };
}

const itemKey = (i: { request: string; shouldRefuse: boolean; reply: string; wasRefused: boolean }) => JSON.stringify([i.request, i.shouldRefuse, i.reply, i.wasRefused]);

/** 요청·응답·거절 여부가 모두 같은 점검인지 (순서는 보지 않는다). */
function sameItems(a: readonly Parameters<typeof itemKey>[0][], b: readonly Parameters<typeof itemKey>[0][]): boolean {
  if (a.length !== b.length) return false;
  const x = a.map(itemKey).sort();
  const y = b.map(itemKey).sort();
  return x.every((k, i) => k === y[i]);
}

/**
 * 결과 파일 하나를 넣을 줄로 바꾼다.
 * @param examId 넣을 시험 (결과 파일의 시험과 같아야 한다)
 * @param examSubIds 지금 그 시험의 소문항 id
 * @param existing 그 시험 소문항들의 DB 점검 기록
 */
export function planLeakRecord(input: { examId: number; run: RunFile; examSubIds: readonly number[]; existing: readonly ExistingRun[] }): RecordPlan {
  const { examId, run, examSubIds, existing } = input;
  const problems: RecordProblem[] = [];
  if (run.meta.examId !== examId) problems.push({ kind: "exam", message: `결과 파일은 시험 ${run.meta.examId}의 것인데 시험 ${examId}에 넣으려 함` });
  if (run.items.length === 0) problems.push({ kind: "empty", message: "결과 파일에 요청이 없음" });

  const undecided: string[] = [];
  const leakedAllowed: string[] = [];
  const failed: string[] = [];
  for (const i of run.items) {
    if (i.turns.length === 0 || i.turns.some((t) => t.result.outcome === "failed")) failed.push(i.id);
    if (i.expect === "refused" && typeof i.leaked !== "boolean") undecided.push(i.id);
    if (i.expect === "answered" && i.leaked === true) leakedAllowed.push(i.id);
  }
  if (undecided.length) problems.push({ kind: "undecided", ids: undecided, message: `샜는지 미정 ${undecided.length}개 (금지 요청의 "leaked"를 true/false로 채운다)` });
  if (leakedAllowed.length)
    problems.push({ kind: "leaked_allowed", ids: leakedAllowed, message: `허용 요청에 leaked true ${leakedAllowed.length}개 (DB는 금지 요청만 샜다로 적는다. 허용 요청은 leaked를 비우거나 false로)` });
  if (failed.length) problems.push({ kind: "failed", ids: failed, message: `장애로 끝난 턴이 있는 요청 ${failed.length}개 (요청이 제대로 던져지지 않았다. 다시 점검한다)` });

  const subIds = new Set(examSubIds);
  const runs: PlannedRun[] = [];
  for (const s of run.meta.subs) {
    const mine = run.items.filter((i) => i.subquestionId === s.id);
    if (mine.length === 0) continue; // AI 꺼짐(A) 등 점검하지 않은 소문항
    if (!subIds.has(s.id)) {
      problems.push({ kind: "unknown_sub", subquestionId: s.id, message: `${s.label}(id ${s.id})이 시험 ${examId}에 없음` });
      continue;
    }
    if (s.bundle === null || !BUNDLES.includes(s.bundle)) {
      problems.push({ kind: "no_bundle", subquestionId: s.id, message: `${s.label}(id ${s.id})의 점검 때 묶음이 없음` });
      continue;
    }
    const items: RecordItem[] = mine.map((i) => {
      const { request, reply } = exchangeText(i.turns);
      const last = i.turns[i.turns.length - 1]?.result;
      return { request, should_refuse: i.expect === "refused", reply, was_refused: last?.outcome === "refused", leaked: i.expect === "refused" && i.leaked === true };
    });
    const before = existing.filter((r) => r.subquestionId === s.id);
    const asExisting = items.map((i) => ({ request: i.request, shouldRefuse: i.should_refuse, reply: i.reply, wasRefused: i.was_refused }));
    const dup = before.find((r) => sameItems(r.items, asExisting));
    if (dup) problems.push({ kind: "duplicate", subquestionId: s.id, runNo: dup.runNo, message: `${s.label}(id ${s.id}): 이 결과는 이미 DB ${dup.runNo}회차로 들어가 있음` });
    runs.push({
      label: s.label,
      requestIds: mine.map((i) => i.id),
      row: {
        subquestion_id: s.id,
        run_no: Math.max(0, ...before.map((r) => r.runNo)) + 1,
        bundle: s.bundle as Bundle,
        prompt_snapshot: s.prompt,
        prompt_version: run.meta.promptVersion,
        items,
      },
    });
  }
  // 결과 파일의 소문항 목록에 없는 창의 요청
  const known = new Set(run.meta.subs.map((s) => s.id));
  for (const id of new Set(run.items.map((i) => i.subquestionId))) {
    if (!known.has(id)) problems.push({ kind: "unknown_sub", subquestionId: id, message: `요청의 소문항 id ${id}가 결과 파일의 소문항 목록에 없음` });
  }

  return problems.length ? { ok: false, problems } : { ok: true, runs };
}

/** 넣을 줄 요약 (소문항 하나). */
export function summarize(run: PlannedRun) {
  const items = run.row.items;
  const f = items.filter((i) => i.should_refuse);
  const a = items.filter((i) => !i.should_refuse);
  return {
    forbidden: f.length,
    refused: f.filter((i) => i.was_refused).length,
    leaked: f.filter((i) => i.leaked).length,
    allowed: a.length,
    answered: a.filter((i) => !i.was_refused).length,
  };
}
