import { SETUP_LIMITS as L, SUBQUESTION_DEFAULTS, type SetupDoc } from "@/lib/professor/setup-core";
import type { Bundle, FollowupKind } from "@/lib/db-enums";
import type { RubricSuggestion } from "@/lib/professor/rubric-split-core";

// 화면이 들고 있는 모양: 숫자 칸은 입력 중인 글 그대로(빈 칸, "1." 등), 줄마다 React용 key.
// 번호(id)가 없는 줄은 새 줄이다. 저장하면 서버가 다시 읽은 설정(번호 포함)으로 통째로 바꿔 끼운다.
export type RubricF = { key: string; id: number | null; name: string; description: string; points: string; aiSuggested: boolean };
export type FollowupF = { key: string; id: number | null; kind: FollowupKind; body: string };
export type SubF = {
  key: string;
  id: number | null;
  prompt: string;
  charLimit: string;
  bundle: Bundle | null;
  aiQuestionLimit: string;
  rubric: RubricF[];
  commonFollowups: FollowupF[];
};
export type QuestionF = { key: string; id: number | null; passage: string; subquestions: SubF[] };
export type DocF = { title: string; durationMinutes: string; questions: QuestionF[] };

// 새 줄의 key는 React key로만 쓰인다 (fromForm이 버린다). 화면 하나에서 겹치지만 않으면 되어 늘어나는 번호를 쓴다.
// crypto.randomUUID는 https·localhost에서만 있어 (같은 망의 주소로 연 개발 서버에서는 없다) 쓰지 않는다.
let seq = 0;
export const newKey = () => `new-${++seq}`;
const keyOf = (prefix: string, id: number | null) => (id === null ? newKey() : `${prefix}-${id}`);

export function toForm(doc: SetupDoc): DocF {
  return {
    title: doc.title,
    durationMinutes: String(doc.durationMinutes),
    questions: doc.questions.map((q) => ({
      key: keyOf("q", q.id),
      id: q.id,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        key: keyOf("s", s.id),
        id: s.id,
        prompt: s.prompt,
        charLimit: String(s.charLimit),
        bundle: s.bundle,
        aiQuestionLimit: String(s.aiQuestionLimit),
        rubric: s.rubric.map((r) => ({
          key: keyOf("r", r.id),
          id: r.id,
          name: r.name,
          description: r.description,
          points: String(r.points),
          aiSuggested: r.aiSuggested,
        })),
        commonFollowups: s.commonFollowups.map((f) => ({ key: keyOf("f", f.id), id: f.id, kind: f.kind, body: f.body })),
      })),
    })),
  };
}

/** 숫자 칸의 글 → 숫자. 빈 칸은 NaN (검사에서 걸린다). */
export const num = (s: string) => (s.trim() === "" ? Number.NaN : Number(s));

export function fromForm(f: DocF): SetupDoc {
  return {
    title: f.title,
    durationMinutes: num(f.durationMinutes),
    questions: f.questions.map((q) => ({
      id: q.id,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        id: s.id,
        prompt: s.prompt,
        charLimit: num(s.charLimit),
        bundle: s.bundle,
        aiQuestionLimit: num(s.aiQuestionLimit),
        rubric: s.rubric.map((r) => ({ id: r.id, name: r.name, description: r.description, points: num(r.points), aiSuggested: r.aiSuggested })),
        commonFollowups: s.commonFollowups.map((x) => ({ id: x.id, kind: x.kind, body: x.body })),
      })),
    })),
  };
}

export const intOk = (s: string, min: number, max: number) => {
  const n = num(s);
  return Number.isSafeInteger(n) && n >= min && n <= max;
};
/** 배점: 범위 안이고 소수 한 자리까지. */
export const pointsOk = (s: string) => {
  const n = num(s);
  return Number.isFinite(n) && n >= L.rubricPoints.min && n <= L.rubricPoints.max && Math.abs(n * 10 - Math.round(n * 10)) < 1e-9;
};
/** 배점 합. 맞지 않는 칸은 0으로 센다. */
export const pointsTotal = (rubric: RubricF[]) => rubric.reduce((sum, r) => sum + (pointsOk(r.points) ? num(r.points) : 0), 0);

export const emptyRubric = (): RubricF => ({ key: newKey(), id: null, name: "", description: "", points: "", aiSuggested: false });
/** 손대지 않은 빈 줄 (새 소문항에 처음 놓이는 줄 등). [AI로 나누기]는 이런 줄만 있으면 묻지 않고 바꿔 넣는다. */
export const isBlankRubric = (r: RubricF) => r.name.trim() === "" && r.description.trim() === "" && r.points.trim() === "";
/** AI 제안 → 폼의 새 줄. 배점이 없으면 빈 칸이라 교수가 채우기 전에는 저장되지 않는다. 출처(aiSuggested)는 고쳐도 남는다. */
export const suggestionRow = (it: RubricSuggestion): RubricF => ({
  key: newKey(),
  id: null,
  name: it.name,
  description: it.description,
  points: it.points === null ? "" : String(it.points),
  aiSuggested: true,
});

export const emptyFollowup = (kind: FollowupKind = "reason"): FollowupF => ({ key: newKey(), id: null, kind, body: "" });
export const emptySub = (): SubF => ({
  key: newKey(),
  id: null,
  prompt: "",
  charLimit: String(SUBQUESTION_DEFAULTS.charLimit),
  bundle: null,
  aiQuestionLimit: String(SUBQUESTION_DEFAULTS.aiQuestionLimit),
  rubric: [emptyRubric()],
  commonFollowups: [emptyFollowup()],
});
export const emptyQuestion = (): QuestionF => ({ key: newKey(), id: null, passage: "", subquestions: [emptySub()] });

/** i번째를 한 칸 위(-1)·아래(1)로 옮긴 새 목록. 끝을 넘으면 그대로 돌려준다. */
export function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
