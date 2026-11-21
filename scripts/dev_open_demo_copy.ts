// 개발·시연용: 시험 하나를 같은 교수의 새 시험으로 베껴 "응시 중"까지 연다 (학생 LMS 응시 흐름 확인용).
// dev_copy_exam_ready.ts와 같은 순서로 문항·소문항·채점 기준·확인 질문 샘플·강의자료(Storage 복사 + 쪽 글자)를 베끼고,
// 원본의 응시 외국어·문항 번역(content_translations)·개념어 대응표(exam_glossaries)까지 옮겨 [응시 열기]가 막히지 않게 한다.
// 실행: pnpm exec tsx --env-file=.env.local scripts/dev_open_demo_copy.ts --from <시험 번호> --title "..." --code <새 시험ID>
//   * 상태는 상태 함수로만 바꾼다: draft → checking → ready, 번역·대응표를 넣은 뒤 ready → open.
//   * 원본에는 아무것도 쓰지 않는다. 응시 줄은 만들지 않는다 (학생이 들어올 때 생긴다).
//   * 서버 열쇠를 쓴다. 값은 찍지 않는다.
import { parseArgs } from "node:util";

import { parseExamCode } from "../src/lib/exam-code";
import { readMaterialPageRows } from "../src/lib/materials/repo";
import { connect, type Db } from "./lib/common";

type IdMap = Map<number, number>;

async function changeStatus(db: Db, examId: number, from: "draft" | "checking" | "ready", to: "checking" | "ready" | "open") {
  const { data, error } = await db.rpc("change_exam_status", { p_exam_id: examId, p_from: from, p_to: to, p_actor: "system" });
  if (error || data !== true) throw new Error(`change_exam_status ${from}→${to} failed: ${error?.message ?? data}`);
}

/** 문항·소문항·채점 기준·확인 질문 샘플을 베끼고, 원본 번호 → 새 번호를 돌려준다 (번역을 옮길 때 쓴다). */
async function copyQuestions(db: Db, fromExam: number, toExam: number) {
  const questionIds: IdMap = new Map();
  const subquestionIds: IdMap = new Map();
  const sampleIds: IdMap = new Map();
  const qs = await db
    .from("questions")
    .select("id, position, passage, subquestions (id, position, prompt, char_limit, bundle, ai_question_limit, rubric_items (position, name, description, points), followup_samples (id, kind, body, is_common))")
    .eq("exam_id", fromExam)
    .order("position");
  if (qs.error) throw new Error(`questions lookup failed: ${qs.error.message}`);
  for (const q of qs.data) {
    const nq = await db.from("questions").insert({ exam_id: toExam, position: q.position, passage: q.passage }).select("id").single();
    if (nq.error) throw new Error(`question insert failed: ${nq.error.message}`);
    questionIds.set(q.id, nq.data.id);
    for (const s of q.subquestions) {
      const ns = await db
        .from("subquestions")
        .insert({ question_id: nq.data.id, position: s.position, prompt: s.prompt, char_limit: s.char_limit, bundle: s.bundle, ai_question_limit: s.ai_question_limit })
        .select("id")
        .single();
      if (ns.error) throw new Error(`subquestion insert failed: ${ns.error.message}`);
      subquestionIds.set(s.id, ns.data.id);
      if (s.rubric_items.length) {
        const r = await db.from("rubric_items").insert(s.rubric_items.map((x) => ({ ...x, subquestion_id: ns.data.id })));
        if (r.error) throw new Error(`rubric insert failed: ${r.error.message}`);
      }
      for (const f of s.followup_samples) {
        const nf = await db.from("followup_samples").insert({ subquestion_id: ns.data.id, kind: f.kind, body: f.body, is_common: f.is_common }).select("id").single();
        if (nf.error) throw new Error(`followup_samples insert failed: ${nf.error.message}`);
        sampleIds.set(f.id, nf.data.id);
      }
    }
  }
  return { questionIds, subquestionIds, sampleIds };
}

async function copyMaterials(db: Db, fromExam: number, toExam: number) {
  const ms = await db
    .from("materials")
    .select("id, kind, source_type, file_name, storage_path, converted_by, material_pages (count)")
    .eq("exam_id", fromExam)
    .order("id");
  if (ms.error) throw new Error(`materials lookup failed: ${ms.error.message}`);
  for (const m of ms.data) {
    const path = `exams/${toExam}/${m.storage_path.split("/").pop()}`;
    const cp = await db.storage.from("materials").copy(m.storage_path, path);
    if (cp.error) throw new Error(`storage copy failed (${m.storage_path}): ${cp.error.message}`);
    const nm = await db
      .from("materials")
      .insert({ exam_id: toExam, kind: m.kind, source_type: m.source_type, file_name: m.file_name, storage_path: path, converted_by: m.converted_by })
      .select("id")
      .single();
    if (nm.error) throw new Error(`material insert failed: ${nm.error.message}`);
    const pages = await readMaterialPageRows(db, m.id, (m.material_pages as unknown as { count: number }[])[0]?.count ?? 0);
    if (!pages.length) continue;
    const pg = await db.from("material_pages").insert(pages.map((p) => ({ material_id: nm.data.id, page_no: p.page, body: p.body })));
    if (pg.error) throw new Error(`material_pages insert failed: ${pg.error.message}`);
  }
}

/** 원본의 문항 번역을 새 문항 번호로 옮긴다. 준비 완료 상태에서 부른다 (앱도 준비 완료에서 번역을 만든다). */
async function copyTranslations(db: Db, ids: Awaited<ReturnType<typeof copyQuestions>>) {
  const or = [
    `question_id.in.(${[...ids.questionIds.keys()].join(",")})`,
    `subquestion_id.in.(${[...ids.subquestionIds.keys()].join(",")})`,
    ids.sampleIds.size ? `followup_sample_id.in.(${[...ids.sampleIds.keys()].join(",")})` : null,
  ].filter(Boolean).join(",");
  const ts = await db.from("content_translations").select("question_id, subquestion_id, followup_sample_id, part, language, body").or(or);
  if (ts.error) throw new Error(`content_translations lookup failed: ${ts.error.message}`);
  const mapId = (map: IdMap, id: number | null) => (id === null ? null : (map.get(id) ?? null));
  const rows = ts.data.map((t) => ({
    question_id: mapId(ids.questionIds, t.question_id),
    subquestion_id: mapId(ids.subquestionIds, t.subquestion_id),
    followup_sample_id: mapId(ids.sampleIds, t.followup_sample_id),
    part: t.part,
    language: t.language,
    body: t.body,
  }));
  if (rows.length) {
    const ins = await db.from("content_translations").insert(rows);
    if (ins.error) throw new Error(`content_translations insert failed: ${ins.error.message}`);
  }
  return rows.length;
}

async function copyGlossary(db: Db, fromExam: number, toExam: number) {
  const g = await db.from("exam_glossaries").select("prompt_version, terms").eq("exam_id", fromExam);
  if (g.error) throw new Error(`exam_glossaries lookup failed: ${g.error.message}`);
  if (!g.data.length) return 0;
  const ins = await db.from("exam_glossaries").insert(g.data.map((x) => ({ ...x, exam_id: toExam })));
  if (ins.error) throw new Error(`exam_glossaries insert failed: ${ins.error.message}`);
  return g.data.length;
}

async function main() {
  const { values } = parseArgs({ options: { from: { type: "string" }, title: { type: "string" }, code: { type: "string" } } });
  if (!values.from || !values.title || !values.code) throw new Error("--from, --title, --code 가 모두 필요하다");
  const code = parseExamCode(values.code);
  if (!code) throw new Error("--code 형식이 맞지 않는다 (글자·숫자·'-' 4~20자)");
  const db = connect();
  const src = await db.from("exams").select("*").eq("id", Number(values.from)).single();
  if (src.error) throw new Error(`source exam lookup failed: ${src.error.message}`);
  const exam = src.data;

  const created = await db
    .from("exams")
    .insert({
      professor_id: exam.professor_id,
      title: values.title,
      duration_minutes: exam.duration_minutes,
      rulebook_version: exam.rulebook_version,
      foreign_languages: exam.foreign_languages,
      exam_code: code,
    })
    .select("id, exam_code")
    .single();
  if (created.error) throw new Error(`exam insert failed: ${created.error.message}`);
  const newId = created.data.id;

  const ids = await copyQuestions(db, exam.id, newId);
  await copyMaterials(db, exam.id, newId);
  await changeStatus(db, newId, "draft", "checking");
  await changeStatus(db, newId, "checking", "ready");
  const translations = await copyTranslations(db, ids);
  const glossaries = await copyGlossary(db, exam.id, newId);
  await changeStatus(db, newId, "ready", "open");
  console.log(`exam ${newId} "${values.title}" is open (exam ID ${created.data.exam_code}, translations ${translations}, glossaries ${glossaries}, from exam ${exam.id})`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
