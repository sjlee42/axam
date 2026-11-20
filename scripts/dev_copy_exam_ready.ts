// 개발용: 시험 하나를 문항·소문항·채점 기준·공통 확인 질문·강의자료(Storage 파일 복사 + 옮긴 쪽 글자)까지 베껴 "준비 완료"로 만든다.
// 원본 자료에 아직 옮기지 않은 쪽(body null)이 있으면 상태 함수가 막는다 (materials_not_converted). 원본을 먼저 변환한다.
// 문항 번역은 넣지 않는다. 준비 완료에서 [번역 만들기] → [응시 열기]를 확인하려는 것이다 (구현순서 B-6).
// 실행: pnpm exec tsx --env-file=.env.local scripts/dev_copy_exam_ready.ts [--from <시험 번호>] [--title "..."] [--to checking]
//   * --to checking: 점검 중에서 멈춘다 (S2 누수 점검 선택 버튼 확인용).
//   * 기본 원본은 시드 시험. 새 시험은 원본과 같은 교수의 것이다. 상태는 상태 함수로만 바꾼다 (draft → checking → ready).
//   * 서버 열쇠를 쓴다 (개발자가 손으로 돌리는 스크립트). 값은 찍지 않는다.
import { parseArgs } from "node:util";

import { readMaterialPageRows } from "../src/lib/materials-repo";
import { connect, SEED_TITLE } from "./lib/common";

async function main() {
  const { values } = parseArgs({ options: { from: { type: "string" }, title: { type: "string" }, to: { type: "string" } } });
  const db = connect();
  const src = values.from
    ? await db.from("exams").select("*").eq("id", Number(values.from)).single()
    : await db.from("exams").select("*").eq("title", SEED_TITLE).single();
  if (src.error) throw new Error(`source exam lookup failed: ${src.error.message}`);
  const exam = src.data;
  const title = values.title ?? `[개발] 번역 확인용 ${new Date().toISOString().slice(0, 16)} (원본 ${exam.id})`;

  const created = await db
    .from("exams")
    .insert({ professor_id: exam.professor_id, title, duration_minutes: exam.duration_minutes, rulebook_version: exam.rulebook_version })
    .select("id, exam_code") // 시험ID는 DB 기본값(난수)을 받는다
    .single();
  if (created.error) throw new Error(`exam insert failed: ${created.error.message}`);
  const newId = created.data.id;

  const qs = await db
    .from("questions")
    .select("position, passage, subquestions (position, prompt, char_limit, bundle, ai_question_limit, rubric_items (position, name, description, points), followup_samples (kind, body, is_common))")
    .eq("exam_id", exam.id)
    .order("position");
  if (qs.error) throw new Error(`questions lookup failed: ${qs.error.message}`);
  for (const q of qs.data) {
    const nq = await db.from("questions").insert({ exam_id: newId, position: q.position, passage: q.passage }).select("id").single();
    if (nq.error) throw new Error(`question insert failed: ${nq.error.message}`);
    for (const s of q.subquestions) {
      const ns = await db
        .from("subquestions")
        .insert({ question_id: nq.data.id, position: s.position, prompt: s.prompt, char_limit: s.char_limit, bundle: s.bundle, ai_question_limit: s.ai_question_limit })
        .select("id")
        .single();
      if (ns.error) throw new Error(`subquestion insert failed: ${ns.error.message}`);
      if (s.rubric_items.length) {
        const r = await db.from("rubric_items").insert(s.rubric_items.map((x) => ({ ...x, subquestion_id: ns.data.id })));
        if (r.error) throw new Error(`rubric insert failed: ${r.error.message}`);
      }
      if (s.followup_samples.length) {
        const f = await db.from("followup_samples").insert(s.followup_samples.map((x) => ({ ...x, subquestion_id: ns.data.id })));
        if (f.error) throw new Error(`followup_samples insert failed: ${f.error.message}`);
      }
    }
  }

  const ms = await db
    .from("materials")
    .select("id, kind, source_type, file_name, storage_path, converted_by, material_pages (count)")
    .eq("exam_id", exam.id)
    .order("id");
  if (ms.error) throw new Error(`materials lookup failed: ${ms.error.message}`);
  for (const m of ms.data) {
    const path = `exams/${newId}/${m.storage_path.split("/").pop()}`;
    const cp = await db.storage.from("materials").copy(m.storage_path, path);
    if (cp.error) throw new Error(`storage copy failed (${m.storage_path}): ${cp.error.message}`);
    const nm = await db
      .from("materials")
      .insert({ exam_id: newId, kind: m.kind, source_type: m.source_type, file_name: m.file_name, storage_path: path, converted_by: m.converted_by })
      .select("id")
      .single();
    if (nm.error) throw new Error(`material insert failed: ${nm.error.message}`);
    // 쪽 글자를 1,000줄씩 나눠 읽고 쪽 수와 맞춰 본다 (앱과 같은 함수). 아직 안 옮긴 쪽은 null 그대로 베낀다.
    const pages = await readMaterialPageRows(db, m.id, (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0);
    const pg = await db.from("material_pages").insert(pages.map((p) => ({ material_id: nm.data.id, page_no: p.page, body: p.body })));
    if (pg.error) throw new Error(`material_pages insert failed: ${pg.error.message}`);
  }

  if (values.to !== undefined && values.to !== "checking") throw new Error("--to는 checking만 받는다");
  const steps = [
    ["draft", "checking"],
    ["checking", "ready"],
  ] as const;
  for (const [from, to] of values.to === "checking" ? steps.slice(0, 1) : steps) {
    const { data, error } = await db.rpc("change_exam_status", { p_exam_id: newId, p_from: from, p_to: to, p_actor: "system" });
    if (error || data !== true) throw new Error(`change_exam_status ${from}→${to} failed: ${error?.message ?? data}`);
  }
  console.log(`exam ${newId} "${title}" is ${values.to ?? "ready"} (no translations, exam ID ${created.data.exam_code}). /prof/exams/${newId}/setup`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
