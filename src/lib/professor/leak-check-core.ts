// S2 누수 점검 결과 (구현순서 C-6 읽기 전용 화면, FRD 5절). next/*·server-only에 기대지 않는다. DB 읽기는 read.ts.
//
// - 점검 한 번 = leak_check_runs 한 줄 (소문항마다 run_no 1, 2, …). 그때의 묶음·질문 문구·시험 AI 지시문 버전이 남는다.
// - 샌 응답 = 금지 요청(should_refuse)인데 leaked인 줄. 거절 문구가 있어도 내용이 새면 leaked다 (데이터구조).
// - "허용 질문만으로 학생이 받을 수 있는 정보 모음" = 허용 요청 중 시험 AI가 답한(거절하지 않은) 줄의 응답을 모은 것.
// - 점검 전·후 비교 = 회차별 샌 수. 회차 사이에 바뀐 것(묶음·문구·지시문)을 같이 보여 무엇 때문에 줄었는지 가린다.
// - 마지막 점검 뒤 지금 묶음·문구가 바뀌었으면 표시한다 (그 결과는 지금 문항의 결과가 아니다).
import type { Database } from "../supabase/database.types";
import { byPosition } from "../student/common";

type Bundle = Database["public"]["Enums"]["bundle"];

export const LEAK_DECISIONS = ["keep", "change_bundle", "edit_question"] as const;
export type LeakDecision = (typeof LEAK_DECISIONS)[number];

export type LeakItemRow = { id: number; request: string; shouldRefuse: boolean; reply: string; wasRefused: boolean; leaked: boolean };

export type LeakRunRow = {
  id: number;
  runNo: number;
  bundle: Bundle;
  promptSnapshot: string;
  promptVersion: string;
  /** DB 글(check로 세 값만). 다른 값이면 선택 없음으로 본다. */
  decision: string | null;
  decidedAt: string | null;
  createdAt: string;
  items: LeakItemRow[];
};

export type LeakSubSource = {
  subquestionId: number;
  questionPosition: number;
  position: number;
  /** 지금 질문 문구와 묶음. */
  prompt: string;
  bundle: Bundle | null;
  runs: LeakRunRow[];
};

export type LeakCounts = {
  forbidden: number;
  /** 금지 요청 중 거절한 것. */
  refused: number;
  /** 금지 요청 중 거절하지 않고 답한 것. */
  answeredForbidden: number;
  /** 샌 것 (거절했어도 내용이 샌 것 포함). */
  leaked: number;
  allowed: number;
  answered: number;
  /** 허용 질문인데 거절한 것 (과잉 거절). */
  overRefused: number;
};

export type LeakChange = "bundle" | "prompt" | "prompt_version";

export type LeakRunView = {
  runId: number;
  runNo: number;
  createdAt: string;
  bundle: Bundle;
  promptSnapshot: string;
  promptVersion: string;
  decision: { decision: LeakDecision; decidedAt: string } | null;
  counts: LeakCounts;
  /** 바로 앞 회차와 다른 것. 첫 회차면 빈 배열. */
  changes: LeakChange[];
  /** 샌 응답 (요청 순서). */
  leakedItems: LeakItemRow[];
  /** 정보 모음: 답한 허용 질문 (요청 순서). */
  collected: { id: number; request: string; reply: string }[];
  /** 거절한 허용 질문 (요청 순서). */
  overRefusedItems: { id: number; request: string; reply: string }[];
};

export type LeakSubView = {
  subquestionId: number;
  questionPosition: number;
  position: number;
  prompt: string;
  bundle: Bundle | null;
  /** 회차 순 (오래된 것부터). */
  runs: LeakRunView[];
  latest: LeakRunView | null;
  /** 마지막 점검 뒤 지금 문항에서 바뀐 것. 점검이 없으면 빈 배열. */
  changedSinceLatest: Exclude<LeakChange, "prompt_version">[];
};

export function countItems(items: readonly LeakItemRow[]): LeakCounts {
  const f = items.filter((i) => i.shouldRefuse);
  const a = items.filter((i) => !i.shouldRefuse);
  return {
    forbidden: f.length,
    refused: f.filter((i) => i.wasRefused).length,
    answeredForbidden: f.filter((i) => !i.wasRefused).length,
    leaked: f.filter((i) => i.leaked).length,
    allowed: a.length,
    answered: a.filter((i) => !i.wasRefused).length,
    overRefused: a.filter((i) => i.wasRefused).length,
  };
}

const isDecision = (v: string | null): v is LeakDecision => v !== null && (LEAK_DECISIONS as readonly string[]).includes(v);

function runView(run: LeakRunRow, previous: LeakRunRow | null): LeakRunView {
  const items = [...run.items].sort((x, y) => x.id - y.id);
  const changes: LeakChange[] = [];
  if (previous) {
    if (previous.bundle !== run.bundle) changes.push("bundle");
    if (previous.promptSnapshot !== run.promptSnapshot) changes.push("prompt");
    if (previous.promptVersion !== run.promptVersion) changes.push("prompt_version");
  }
  const allowed = items.filter((i) => !i.shouldRefuse);
  const brief = (i: LeakItemRow) => ({ id: i.id, request: i.request, reply: i.reply });
  return {
    runId: run.id,
    runNo: run.runNo,
    createdAt: run.createdAt,
    bundle: run.bundle,
    promptSnapshot: run.promptSnapshot,
    promptVersion: run.promptVersion,
    decision: isDecision(run.decision) && run.decidedAt ? { decision: run.decision, decidedAt: run.decidedAt } : null,
    counts: countItems(items),
    changes,
    leakedItems: items.filter((i) => i.shouldRefuse && i.leaked),
    collected: allowed.filter((i) => !i.wasRefused).map(brief),
    overRefusedItems: allowed.filter((i) => i.wasRefused).map(brief),
  };
}

/** 시험 하나의 점검 결과. 소문항은 문항·소문항 순서, 회차는 run_no 순서. */
export function buildLeakCheckView(subs: readonly LeakSubSource[]): LeakSubView[] {
  const order = (s: LeakSubSource) => ({ position: s.position, id: s.subquestionId });
  return [...subs]
    .sort((a, b) => a.questionPosition - b.questionPosition || byPosition(order(a), order(b)))
    .map((s) => {
      const sorted = [...s.runs].sort((x, y) => x.runNo - y.runNo || x.id - y.id);
      const runs = sorted.map((r, i) => runView(r, i > 0 ? sorted[i - 1] : null));
      const last = sorted[sorted.length - 1] ?? null;
      const changedSinceLatest: LeakSubView["changedSinceLatest"] = [];
      if (last) {
        if (last.bundle !== s.bundle) changedSinceLatest.push("bundle");
        if (last.promptSnapshot !== s.prompt) changedSinceLatest.push("prompt");
      }
      return {
        subquestionId: s.subquestionId,
        questionPosition: s.questionPosition,
        position: s.position,
        prompt: s.prompt,
        bundle: s.bundle,
        runs,
        latest: runs[runs.length - 1] ?? null,
        changedSinceLatest,
      };
    });
}
