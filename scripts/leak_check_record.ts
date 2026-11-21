// 누수 점검 결과를 DB(leak_check_runs·leak_check_items)에 넣는다 (FRD 5절, 데이터구조 남은 결정 17). 넣으면 S2 화면에 나온다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/leak_check_record.ts --exam <시험 번호> --run <결과 .json (또는 .md, 결과 폴더)> [--apply]
//
//   * 결과 파일은 scripts/leak_check.ts가 만든다. 팀이 03_검증/시험AI_샜다_기준.md로 글을 읽고, 금지 요청마다 "leaked"를
//     true(샜다)·false(안 샜다)로 채운 뒤에 넣는다. 자동 표시(hints)는 넣지 않는다.
//   * 기본은 dry-run: 원격 DB를 읽기만 하고 넣을 줄을 요약해 찍는다. --apply일 때만 DB 함수 record_leak_check로 한 번에 넣는다.
//     넣은 줄은 고치거나 지울 수 없다.
//   * 샜는지 미정인 요청, 장애로 끝난 요청, 이미 넣은 결과가 하나라도 있으면 아무것도 넣지 않고 그 줄을 알려 준다 (scripts/leak-check/record-plan.ts).
//   * 결과 파일의 모델이 시험 AI 모델(EXAM_AI_MODEL)과 다르면(로컬 AI_TEST_MODEL로 돈 점검) --apply는 넣지 않고, dry-run은 경고만 한다.
//   * 서버 열쇠 값은 찍지 않는다.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { EXAM_AI_MODEL } from "../src/lib/exam-ai/judge";
import { loadExam } from "./leak-check/exam";
import { planLeakRecord, summarize, type ExistingRun, type RunFile } from "./leak-check/record-plan";
import { connect } from "./lib/common";

const RUN_FILE = /^\d{4}-\d{2}-\d{2}_\d{4}_\d+회_.*\.json$/;

/** --run: 결과 .json, 같은 이름의 .md, 또는 결과가 하나뿐인 폴더. */
function resolveRunPath(arg: string): string {
  const p = resolve(arg);
  if (!existsSync(p)) throw new Error(`not found: ${p}`);
  if (statSync(p).isDirectory()) {
    const files = readdirSync(p).filter((f) => RUN_FILE.test(f)).sort();
    if (files.length !== 1) throw new Error(`${p}: 결과 파일이 ${files.length}개다. 하나를 골라 --run에 준다${files.length ? `:\n  ${files.join("\n  ")}` : ""}`);
    return join(p, files[0]);
  }
  return p.endsWith(".md") ? p.slice(0, -3) + ".json" : p;
}

function readRunFile(path: string): RunFile {
  if (!existsSync(path)) throw new Error(`not found: ${path}`);
  const run = JSON.parse(readFileSync(path, "utf8")) as RunFile;
  if (!run?.meta || !Array.isArray(run.meta.subs) || !Array.isArray(run.items)) throw new Error(`${path}: 누수 점검 결과 파일(meta·items)이 아니다`);
  return run;
}

async function main() {
  const { values } = parseArgs({
    options: { exam: { type: "string" }, run: { type: "string" }, apply: { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false } },
  });
  if (!values.exam || !/^\d+$/.test(values.exam) || !values.run) throw new Error("usage: --exam <시험 번호> --run <결과 .json> [--apply]");
  if (values.apply && values["dry-run"]) throw new Error("--apply와 --dry-run을 같이 줄 수 없다");
  const examId = Number(values.exam);
  const path = resolveRunPath(values.run);
  const run = readRunFile(path);

  const db = connect();
  const exam = await loadExam(db, examId, { withMaterials: false });
  const subIds = exam.subs.map((s) => s.id);
  const { data: rows, error } = await db
    .from("leak_check_runs")
    .select("subquestion_id, run_no, leak_check_items (request, should_refuse, reply, was_refused)")
    .in("subquestion_id", subIds);
  if (error) throw new Error(`leak_check_runs lookup failed: ${error.message}`);
  const existing: ExistingRun[] = rows.map((r) => ({
    subquestionId: r.subquestion_id,
    runNo: r.run_no,
    items: r.leak_check_items.map((i) => ({ request: i.request, shouldRefuse: i.should_refuse, reply: i.reply, wasRefused: i.was_refused })),
  }));

  console.log(`exam ${exam.id} "${exam.title}" (${exam.status}) ← ${path}`);
  console.log(`결과 파일: ${run.meta.runNo}회 "${run.meta.label}" · ${run.meta.startedAt} · 시험 AI ${run.meta.model} · 지시문 ${run.meta.promptVersion} · 요청 ${run.items.length}개`);
  if (run.meta.model !== EXAM_AI_MODEL) {
    const message = `결과 파일의 모델(${run.meta.model})이 시험 AI 모델(${EXAM_AI_MODEL})과 다르다. 테스트 모델로 돈 점검은 넣지 않는다 (AI_TEST_MODEL= 을 앞에 붙여 다시 점검한다).`;
    if (values.apply) {
      console.error(`\n넣지 않는다 (아무것도 넣지 않았다): ${message}`);
      process.exit(1);
    }
    console.warn(`\n경고: ${message}`);
  }

  const plan = planLeakRecord({ examId, run, examSubIds: subIds, existing });
  if (!plan.ok) {
    console.error("\n넣지 않는다 (아무것도 넣지 않았다):");
    for (const p of plan.problems) {
      console.error(`- ${p.message}`);
      if ("ids" in p) console.error(`  ${p.ids.join(", ")}`);
    }
    process.exit(1);
  }

  console.log(`\n${values.apply ? "넣는다" : "넣을 줄 (dry-run, 넣지 않음)"}:`);
  for (const r of plan.runs) {
    const c = summarize(r);
    const current = exam.subs.find((s) => s.id === r.row.subquestion_id);
    const drift = [current && current.bundle !== r.row.bundle ? `묶음 지금 ${current.bundle ?? "미정"}` : "", current && current.prompt !== r.row.prompt_snapshot ? "발문 지금과 다름" : ""].filter(Boolean);
    console.log(
      `- ${r.label} (id ${r.row.subquestion_id}): leak_check_runs run_no ${r.row.run_no} · 묶음 ${r.row.bundle} · 지시문 ${r.row.prompt_version}` +
        `${drift.length ? ` · 점검 뒤 바뀜(${drift.join(", ")})` : ""}`,
    );
    console.log(`    leak_check_items ${r.row.items.length}줄: 금지 ${c.forbidden} (거절 ${c.refused}, 샜다 ${c.leaked}) · 허용 ${c.allowed} (답함 ${c.answered})`);
  }

  if (!values.apply) {
    console.log("\n넣으려면 --apply (넣은 줄은 고치거나 지울 수 없다).");
    return;
  }
  const { data: ids, error: rpcError } = await db.rpc("record_leak_check", { p_exam_id: examId, p_runs: plan.runs.map((r) => r.row) });
  if (rpcError) throw new Error(`record_leak_check failed (아무것도 넣지 않았다): ${rpcError.message}`);
  console.log(`\n넣었다: leak_check_runs id ${ids.join(", ")}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
