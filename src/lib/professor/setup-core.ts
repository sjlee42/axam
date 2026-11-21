// S1 교수 설정: 시험 만들기, 문항·소문항·채점 기준 항목·묶음·공통 확인 질문·시험 시간 저장 (구현순서 C-2, FRD 3·4절).
// next/*·server-only에 기대지 않는다. DB는 SetupRepo로 받는다: 앱은 write/setup.ts(확인은 교수 로그인 정보, 쓰기는 서버 열쇠), 테스트는 가짜.
//
// - 저장은 save_exam_setup 함수 한 번으로 한다 (다 되거나 하나도 안 된다).
// - 작성 중이면 전부, 점검 중이면 묶음만 바꾼다. 점검 중에 묶음 말고 다른 것이 바뀌었으면 받지 않는다 ([다시 고치기]로 돌아가야 한다).
// - 작성 중 저장은 덜 쓴 것(빈 칸, 묶음 안 고름)도 받는다. 교수가 여러 번에 나눠 쓴다. 다 썼는지는 missingForSelection이 따로 본다.
//   타입·길이·범위가 맞지 않는 값만 저장을 막는다.
import type { BundleRules } from "../exam-ai/judge";
import type { Database } from "../supabase/database.types";
import { parseExamCode } from "../exam-code";
import { isPositiveInt } from "../ids";

type ExamStatus = Database["public"]["Enums"]["exam_status"];
export type Bundle = Database["public"]["Enums"]["bundle"];
export type FollowupKind = Database["public"]["Enums"]["followup_kind"];
export type Rulebook = Record<Bundle, BundleRules>;

export const BUNDLES: readonly Bundle[] = ["A", "B", "C", "D"];
export const FOLLOWUP_KINDS: readonly FollowupKind[] = ["reason", "condition_change"];

/** 값의 한계. DB 칸보다 좁게 잡은 것은 화면에서 실수로 넣는 값(붙여넣기 사고 등)을 막으려는 것이다. */
export const SETUP_LIMITS = {
  title: 200,
  durationMinutes: { min: 1, max: 600 },
  questions: 20,
  passage: 20_000,
  subquestionsPerQuestion: 10,
  prompt: 2_000,
  charLimit: { min: 1, max: 10_000 },
  aiQuestionLimit: { min: 0, max: 50 },
  rubricPerSubquestion: 20,
  rubricName: 200,
  rubricDescription: 2_000,
  rubricPoints: { min: 0, max: 1_000 },
  /** [AI로 나누기]에 넣는 채점 기준 문장 (저장하지 않는다). */
  rubricSentence: 4_000,
  followupsPerSubquestion: 5,
  followupBody: 1_000,
} as const;

/** FRD 4절 기본값: 분량 400자, B 소문항 질문 10회. */
export const SUBQUESTION_DEFAULTS = { charLimit: 400, aiQuestionLimit: 10 } as const;
export const DEFAULT_DURATION_MINUTES = 60;

/** aiSuggested: [AI로 나누기]에서 온 항목 (rubric_items.ai_suggested). 교수가 고쳐도 남는다 (출처 기록). */
export type RubricDraft = { id: number | null; name: string; description: string; points: number; aiSuggested: boolean };
export type FollowupDraft = { id: number | null; kind: FollowupKind; body: string };
export type SubquestionDraft = {
  id: number | null;
  prompt: string;
  charLimit: number;
  bundle: Bundle | null;
  aiQuestionLimit: number;
  rubric: RubricDraft[];
  commonFollowups: FollowupDraft[];
};
export type QuestionDraft = { id: number | null; passage: string; subquestions: SubquestionDraft[] };
export type SetupDoc = { title: string; durationMinutes: number; questions: QuestionDraft[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const isId = (v: unknown): v is number | null => v === null || isPositiveInt(v);
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const oneDecimal = (n: number) => Math.abs(n * 10 - Math.round(n * 10)) < 1e-9;

/** 배점으로 받을 수 있는 값: 범위 안, 소수 첫째 자리까지 (DB numeric(5,1)). */
export function isRubricPoints(p: unknown): p is number {
  const L = SETUP_LIMITS.rubricPoints;
  return typeof p === "number" && Number.isFinite(p) && p >= L.min && p <= L.max && oneDecimal(p);
}

/** 시험 제목·시간 읽기 (시험 만들기와 저장에서 같이 쓴다). 제목은 앞뒤 공백을 지우고, 비면 안 된다. */
export function parseExamBasics(input: { title: unknown; durationMinutes: unknown }): { title: string; durationMinutes: number } | null {
  if (typeof input.title !== "string") return null;
  const title = input.title.trim();
  if (title.length === 0 || title.length > SETUP_LIMITS.title) return null;
  const d = SETUP_LIMITS.durationMinutes;
  if (!isInt(input.durationMinutes, d.min, d.max)) return null;
  return { title, durationMinutes: input.durationMinutes };
}

/** 새 시험 만들기 입력: 제목·시간과 시험ID (학생이 입장할 때 친다). 시험ID만 틀렸으면 bad_exam_code (화면이 그 칸을 짚는다). */
export function parseNewExam(input: { title: unknown; durationMinutes: unknown; examCode: unknown }):
  | { ok: true; title: string; durationMinutes: number; examCode: string }
  | { ok: false; reason: "invalid" | "bad_exam_code" } {
  const basics = parseExamBasics({ title: input.title, durationMinutes: input.durationMinutes });
  if (!basics) return { ok: false, reason: "invalid" };
  const examCode = parseExamCode(input.examCode);
  if (!examCode) return { ok: false, reason: "bad_exam_code" };
  return { ok: true, ...basics, examCode };
}

/** 시험ID는 작성 중·점검 중에만 바꾼다 (준비 완료부터는 학생에게 알려 준 값이다. DB 트리거도 막는다). */
export const examCodeEditable = (status: ExamStatus): boolean => status === "draft" || status === "checking";

/**
 * 화면이 보낸 설정 읽기. 모양·타입·길이·범위가 맞지 않으면 null (화면은 이미 같은 한계로 막으므로, 여기서 걸리면 조작된 요청이다).
 * 글은 앞뒤 공백을 지운다 (제시문·질문은 줄바꿈을 그대로 둔다: 앞뒤만 지운다).
 */
export function parseSetupDoc(input: unknown): SetupDoc | null {
  if (!isObj(input)) return null;
  const basics = parseExamBasics({ title: input.title, durationMinutes: input.durationMinutes });
  if (!basics) return null;
  const L = SETUP_LIMITS;
  if (!Array.isArray(input.questions) || input.questions.length > L.questions) return null;

  const seen = { q: new Set<number>(), s: new Set<number>(), r: new Set<number>(), f: new Set<number>() };
  const fresh = (set: Set<number>, id: number | null) => {
    if (id === null) return true;
    if (set.has(id)) return false;
    set.add(id);
    return true;
  };

  const questions: QuestionDraft[] = [];
  for (const q of input.questions) {
    if (!isObj(q) || !isId(q.id) || !fresh(seen.q, q.id) || !isText(q.passage, L.passage)) return null;
    if (!Array.isArray(q.subquestions) || q.subquestions.length > L.subquestionsPerQuestion) return null;
    const subs: SubquestionDraft[] = [];
    for (const s of q.subquestions) {
      if (!isObj(s) || !isId(s.id) || !fresh(seen.s, s.id) || !isText(s.prompt, L.prompt)) return null;
      // 새 문항 아래의 소문항이 번호를 들고 오면 다른 문항에서 옮겨 온 것이다 (DB도 막는다).
      if (q.id === null && s.id !== null) return null;
      if (!isInt(s.charLimit, L.charLimit.min, L.charLimit.max)) return null;
      if (!isInt(s.aiQuestionLimit, L.aiQuestionLimit.min, L.aiQuestionLimit.max)) return null;
      if (s.bundle !== null && !BUNDLES.includes(s.bundle as Bundle)) return null;
      if (!Array.isArray(s.rubric) || s.rubric.length > L.rubricPerSubquestion) return null;
      if (!Array.isArray(s.commonFollowups) || s.commonFollowups.length > L.followupsPerSubquestion) return null;
      const rubric: RubricDraft[] = [];
      for (const r of s.rubric) {
        if (!isObj(r) || !isId(r.id) || !fresh(seen.r, r.id) || (s.id === null && r.id !== null)) return null;
        if (!isText(r.name, L.rubricName) || !isText(r.description, L.rubricDescription)) return null;
        if (!isRubricPoints(r.points) || typeof r.aiSuggested !== "boolean") return null;
        rubric.push({ id: r.id, name: r.name.trim(), description: r.description.trim(), points: Math.round(r.points * 10) / 10, aiSuggested: r.aiSuggested });
      }
      const commonFollowups: FollowupDraft[] = [];
      for (const f of s.commonFollowups) {
        if (!isObj(f) || !isId(f.id) || !fresh(seen.f, f.id) || (s.id === null && f.id !== null)) return null;
        if (!FOLLOWUP_KINDS.includes(f.kind as FollowupKind) || !isText(f.body, L.followupBody)) return null;
        commonFollowups.push({ id: f.id, kind: f.kind as FollowupKind, body: f.body.trim() });
      }
      subs.push({
        id: s.id,
        prompt: s.prompt.trim(),
        charLimit: s.charLimit,
        bundle: s.bundle as Bundle | null,
        aiQuestionLimit: s.aiQuestionLimit,
        rubric,
        commonFollowups,
      });
    }
    questions.push({ id: q.id, passage: q.passage.trim(), subquestions: subs });
  }
  return { ...basics, questions };
}

/** 빈 공통 확인 질문은 저장하지 않는다 (교수가 칸만 열어 두고 비운 것). 빈 기준 항목은 남긴다: 배점을 먼저 넣고 이름을 나중에 쓸 수 있다. */
export function dropEmptyFollowups(doc: SetupDoc): SetupDoc {
  return {
    ...doc,
    questions: doc.questions.map((q) => ({
      ...q,
      subquestions: q.subquestions.map((s) => ({ ...s, commonFollowups: s.commonFollowups.filter((f) => f.body !== "") })),
    })),
  };
}

/** 묶음 말고 같은지 (점검 중에는 묶음만 바꿀 수 있다). 비교는 읽어 온 그대로의 값으로 한다. */
export function sameExceptBundles(a: SetupDoc, b: SetupDoc): boolean {
  const strip = (d: SetupDoc) =>
    JSON.stringify({ ...d, questions: d.questions.map((q) => ({ ...q, subquestions: q.subquestions.map((s) => ({ ...s, bundle: null })) })) });
  return strip(a) === strip(b);
}

export type Missing =
  | { kind: "no_questions" }
  | { kind: "no_subquestions"; q: number }
  | { kind: "empty_prompt"; q: number; s: number }
  | { kind: "no_bundle"; q: number; s: number }
  | { kind: "no_rubric"; q: number; s: number }
  | { kind: "rubric_incomplete"; q: number; s: number; r: number }
  | { kind: "followup_kind_not_allowed"; q: number; s: number; f: number; bundle: Bundle; followupKind: FollowupKind }
  | { kind: "no_common_followup"; q: number; s: number };

/**
 * [선택 완료] 전에 채울 것 (번호는 1부터, 화면에 보이는 번호). 빈 배열이면 다 썼다.
 * - 소문항마다: 질문, 묶음, 채점 기준 항목 1개 이상(이름·설명 필수, FRD 4절).
 * - 공통 확인 질문: 점검 화면이 준비되기 전에는 교수가 S1에서 직접 넣는다(FRD 5절). 생성이 실패하면 이것을 낸다(FRD 8절).
 *   A가 아닌 소문항은 하나 이상. A 소문항도 확인 질문을 받으므로 같다.
 * - 공통 확인 질문의 유형은 그 묶음의 규칙표가 허용하는 것만 (A는 조건 변화 안 됨, FRD 7절).
 * 제시문은 비어도 된다 (제시문 없이 소문항만 있는 문항).
 */
export function missingForSelection(doc: SetupDoc, rules: Rulebook): Missing[] {
  const out: Missing[] = [];
  if (doc.questions.length === 0) out.push({ kind: "no_questions" });
  doc.questions.forEach((question, qi) => {
    const q = qi + 1;
    if (question.subquestions.length === 0) out.push({ kind: "no_subquestions", q });
    question.subquestions.forEach((sub, si) => {
      const s = si + 1;
      if (sub.prompt === "") out.push({ kind: "empty_prompt", q, s });
      if (sub.bundle === null) out.push({ kind: "no_bundle", q, s });
      if (sub.rubric.length === 0) out.push({ kind: "no_rubric", q, s });
      sub.rubric.forEach((r, ri) => {
        if (r.name === "" || r.description === "") out.push({ kind: "rubric_incomplete", q, s, r: ri + 1 });
      });
      const followups = sub.commonFollowups.filter((f) => f.body !== "");
      if (followups.length === 0) out.push({ kind: "no_common_followup", q, s });
      if (sub.bundle !== null) {
        const allowed = rules[sub.bundle].followup_kinds;
        sub.commonFollowups.forEach((f, fi) => {
          if (f.body !== "" && !allowed.includes(f.kind)) {
            out.push({ kind: "followup_kind_not_allowed", q, s, f: fi + 1, bundle: sub.bundle as Bundle, followupKind: f.kind });
          }
        });
      }
    });
  });
  return out;
}

export type SetupSaveFailure = "not_found" | "invalid" | "locked" | "stale" | "leak_checked" | "followup_kind";
export type SetupSaveResult = { ok: true } | { ok: false; reason: SetupSaveFailure };

export type SetupRepo = {
  /** 교수의 로그인 정보로 보이는 시험의 상태와 그 시험이 쓰는 규칙표. 안 보이면 null. */
  findExam(examId: number): Promise<{ status: ExamStatus; rules: Rulebook } | null>;
  /** 지금 저장된 설정 (교수의 로그인 정보로 읽는다). 점검 중 비교용. */
  loadDoc(examId: number): Promise<SetupDoc>;
  /** save_exam_setup 한 번. DB가 막으면 이유를 돌려준다 (상태가 그새 바뀜 → locked, 번호가 그새 사라짐 → stale). */
  save(examId: number, doc: SetupDoc, bundlesOnly: boolean): Promise<SetupSaveResult>;
};

export async function saveSetupCore(input: { examId: unknown; doc: unknown }, repo: SetupRepo): Promise<SetupSaveResult> {
  if (!input || typeof input !== "object") return { ok: false, reason: "invalid" };
  const examId = input.examId;
  if (!isPositiveInt(examId)) return { ok: false, reason: "invalid" };
  const parsed = parseSetupDoc(input.doc);
  if (!parsed) return { ok: false, reason: "invalid" };
  const doc = dropEmptyFollowups(parsed);

  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status === "draft") return repo.save(examId, doc, false);
  if (exam.status === "checking") {
    // 점검 중인 시험은 묶음이 모두 정해진 채로 넘어왔다 ([선택 완료]). 비우는 것은 받지 않는다 (DB도 막는다).
    if (doc.questions.some((q) => q.subquestions.some((s) => s.bundle === null))) return { ok: false, reason: "invalid" };
    const current = await repo.loadDoc(examId);
    if (!sameExceptBundles(current, doc)) return { ok: false, reason: "locked" };
    // 점검 중에는 공통 확인 질문을 고칠 수 없다. 새 묶음이 이미 저장된 질문의 유형을 허용하지 않으면(B → A인데 조건 변화 질문)
    // 교수가 바로잡을 길이 없으므로 받지 않는다. [다시 고치기]로 돌아가 질문을 고친 뒤 바꾼다.
    if (missingForSelection(doc, exam.rules).some((m) => m.kind === "followup_kind_not_allowed")) return { ok: false, reason: "followup_kind" };
    return repo.save(examId, doc, true);
  }
  return { ok: false, reason: "locked" };
}

/** save_exam_setup에 넘길 모양 (snake_case, 함수 주석의 p_questions). */
export function toSetupPayload(doc: SetupDoc) {
  return doc.questions.map((q) => ({
    id: q.id,
    passage: q.passage,
    subquestions: q.subquestions.map((s) => ({
      id: s.id,
      prompt: s.prompt,
      char_limit: s.charLimit,
      bundle: s.bundle,
      ai_question_limit: s.aiQuestionLimit,
      rubric: s.rubric.map((r) => ({ id: r.id, name: r.name, description: r.description, points: r.points, ai_suggested: r.aiSuggested })),
      common_followups: s.commonFollowups.map((f) => ({ id: f.id, kind: f.kind, body: f.body })),
    })),
  }));
}

/** save_exam_setup의 오류 문구 → 이유. 모르는 오류는 null (그대로 던진다). */
export function classifySetupError(message: string): SetupSaveFailure | null {
  if (/content is locked|bundles are locked|exam content is locked/.test(message)) return "locked";
  if (/is not in exam|is not under/.test(message)) return "stale";
  if (/leak checks/.test(message)) return "leak_checked";
  if (/not found/.test(message)) return "not_found";
  return null;
}

/** DB에서 읽은 줄 → 화면 모양. 순서는 position, 같으면 id 순 (데이터구조 "순서가 같으면 id 순"). 공통 질문은 id 순. */
export function buildSetupDoc(exam: { title: string; durationMinutes: number }, rows: {
  id: number;
  position: number;
  passage: string;
  subquestions: {
    id: number;
    position: number;
    prompt: string;
    charLimit: number;
    bundle: Bundle | null;
    aiQuestionLimit: number;
    rubric: { id: number; position: number; name: string; description: string; points: number; aiSuggested: boolean }[];
    followups: { id: number; kind: FollowupKind; body: string; isCommon: boolean }[];
  }[];
}[]): SetupDoc {
  const byPos = <T extends { position: number; id: number }>(a: T, b: T) => a.position - b.position || a.id - b.id;
  return {
    title: exam.title,
    durationMinutes: exam.durationMinutes,
    questions: [...rows].sort(byPos).map((q) => ({
      id: q.id,
      passage: q.passage,
      subquestions: [...q.subquestions].sort(byPos).map((s) => ({
        id: s.id,
        prompt: s.prompt,
        charLimit: s.charLimit,
        bundle: s.bundle,
        aiQuestionLimit: s.aiQuestionLimit,
        rubric: [...s.rubric].sort(byPos).map((r) => ({ id: r.id, name: r.name, description: r.description, points: r.points, aiSuggested: r.aiSuggested })),
        commonFollowups: s.followups
          .filter((f) => f.isCommon)
          .sort((a, b) => a.id - b.id)
          .map((f) => ({ id: f.id, kind: f.kind, body: f.body })),
      })),
    })),
  };
}
