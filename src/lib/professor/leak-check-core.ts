// S2 누수 점검 결과와 교수의 선택 (구현순서 C-6, FRD 5절). next/*·server-only에 기대지 않는다. DB 읽기는 read.ts.
//
// - 점검 한 번 = leak_check_runs 한 줄 (소문항마다 run_no 1, 2, …). 그때의 묶음·질문 문구·시험 AI 지시문 버전이 남는다.
// - 샌 응답 = 금지 요청(should_refuse)인데 leaked인 줄. 거절 문구가 있어도 내용이 새면 leaked다 (데이터구조).
// - "허용 질문만으로 학생이 받을 수 있는 정보 모음" = 허용 요청 중 시험 AI가 답한(거절하지 않은) 줄의 응답을 모은 것.
// - 점검 전·후 비교 = 회차별 샌 수. 회차 사이에 바뀐 것(묶음·문구·지시문)을 같이 보여 무엇 때문에 줄었는지 가린다.
// - 마지막 점검 뒤 지금 묶음·문구가 바뀌었으면 표시한다 (그 결과는 지금 문항의 결과가 아니다).
import type { Database } from "../supabase/database.types";
import { byPosition } from "../student/common";
import { isPositiveInt } from "../ids";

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

// ── 교수의 선택 (FRD 5절 4번): 소문항마다 마지막 점검 회차에 그대로 두기 / 묶음 바꾸기 / 문항 고치기 ──
//
// - 선택은 그 회차 줄의 decision·decided_at에 적는다. leak_check_runs는 한 번 적으면 고정(DB fill_once)이라 고칠 수 없다.
//   다시 점검하면 새 회차가 생기고 거기서 다시 고른다.
// - 누가: 시험의 주인 교수다. 쓰기는 서버가 주인만 받고(write/leak-check.ts), 시험 주인은 바뀌지 않으므로(exams_guard) 칸을 따로 두지 않는다.
//   두 번째 교수가 생기면 칸을 더한다 (데이터구조 정하지 않은 것 7).
// - 점검 중(checking)에만, 그 소문항의 마지막 회차에만, 아직 고르지 않았을 때만 받는다.
// - 마지막 점검 뒤 묶음이나 질문 문구가 바뀌었으면 받지 않는다: 그 결과는 지금 문항의 결과가 아니다 (화면은 다시 점검하라고 보인다).
// - 고른 뒤 이어지는 일은 이미 있는 기능이다: 묶음 바꾸기 → 설정 화면의 묶음 칸, 문항 고치기 → [다시 고치기](status-core reopen).
type ExamStatus = Database["public"]["Enums"]["exam_status"];

export type LeakDecideResult = { ok: true } | { ok: false; reason: "invalid" | "not_found" | "conflict" | "stale" };

/** 지금 이 소문항에서 고를 수 있는지. 고를 수 있으면 대상 회차 번호(id)를 돌려준다. */
export function decidableRun(examStatus: ExamStatus, sub: LeakSubView): { ok: true; runId: number } | { ok: false; reason: "conflict" | "stale" } {
  if (examStatus !== "checking" || !sub.latest || sub.latest.decision) return { ok: false, reason: "conflict" };
  if (sub.changedSinceLatest.length > 0) return { ok: false, reason: "stale" };
  return { ok: true, runId: sub.latest.runId };
}

export type LeakDecideRepo = {
  /** 교수의 로그인 정보로 보이는 회차의 시험 상태와 그 소문항(모든 회차, 요청은 없어도 된다). 안 보이면 null. */
  findRun(runId: number): Promise<{ examStatus: ExamStatus; sub: LeakSubSource } | null>;
  /** 아직 고르지 않은 회차에만 적는다. 이미 골랐으면 false. */
  decide(runId: number, decision: LeakDecision): Promise<boolean>;
};

export async function decideLeakRunCore(input: { runId: unknown; decision: unknown }, repo: LeakDecideRepo): Promise<LeakDecideResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.runId) || typeof input.decision !== "string" || !isDecision(input.decision)) {
    return { ok: false, reason: "invalid" };
  }
  const found = await repo.findRun(input.runId);
  if (!found) return { ok: false, reason: "not_found" };
  const [sub] = buildLeakCheckView([found.sub]);
  const allowed = decidableRun(found.examStatus, sub);
  if (!allowed.ok) return allowed;
  if (allowed.runId !== input.runId) return { ok: false, reason: "conflict" }; // 마지막 회차가 아니다
  return (await repo.decide(input.runId, input.decision)) ? { ok: true } : { ok: false, reason: "conflict" };
}
