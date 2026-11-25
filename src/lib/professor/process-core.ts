// 답안지의 작성 과정과 응시 요약 (2번 지시서 3-A·3-D). 이미 저장된 로그를 교수가 읽기 좋게 묶는다. 판정하지 않는다.
// next/*·server-only에 기대지 않는다. DB 읽기는 read/answer-sheet.ts.
//
// - 창 벗어남: away_events의 나감·돌아옴 줄을 차례로 짝짓는다. 나간 채 끝나면(돌아옴 없음) 돌아온 시각은 null.
// - 작성 과정은 소문항(답안 칸) 하나의 시간순 목록이다: 열림 · 작성(연속 자동 저장을 묶음) · 붙여넣기 · AI 질문 · 창 벗어남 · 낸 시각.
//   연속 저장은 다른 일이 끼지 않는 동안 한 줄로 묶고 늘어난 글자 수를 적는다.
//   붙여넣기는 앞 수정본과의 차이(끼워 넣은 글)를 앞 80자까지 보인다.
// - 받은 줄 중 그 답안 칸(answerId)·그 소문항·그 응시의 것만 쓴다. 다른 학생·다른 칸의 줄이 섞여 와도 버린다.

export type ProcessRevision = { id: number; answerId: number; body: string; pasted: boolean; createdAt: string };
export type ProcessTurn = { answerId: number; outcome: string; createdAt: string };
export type ProcessAwayEvent = { id: number; attemptId: number; kind: string; stage: string; subquestionId: number | null; round: number | null; createdAt: string };

export type AwaySpan = { leftAt: string; returnedAt: string | null; stage: string; subquestionId: number | null; round: number | null };

/** 나감·돌아옴 줄을 짝짓는다 (줄 번호 순). 나간 채로 또 나감이 오면 앞 것을 그대로 두고, 짝 없는 돌아옴은 버린다. */
export function awaySpans(events: readonly ProcessAwayEvent[], attemptId: number): AwaySpan[] {
  const out: AwaySpan[] = [];
  let open: AwaySpan | null = null;
  for (const e of [...events].filter((x) => x.attemptId === attemptId).sort((a, b) => a.id - b.id)) {
    if (e.kind === "leave" && !open) {
      open = { leftAt: e.createdAt, returnedAt: null, stage: e.stage, subquestionId: e.subquestionId, round: e.round };
      out.push(open);
    } else if (e.kind === "return" && open) {
      open.returnedAt = e.createdAt;
      open = null;
    }
  }
  return out;
}

/** 벗어난 시간(밀리초)의 합. 돌아옴이 없는 것은 셀 수 없어 넣지 않는다. */
export const awayMs = (spans: readonly AwaySpan[]) =>
  spans.reduce((sum, s) => sum + (s.returnedAt ? Math.max(0, Date.parse(s.returnedAt) - Date.parse(s.leftAt)) : 0), 0);

const chars = (s: string) => [...s].length;

/** 붙여넣은 글: 앞 글과 뒤 글의 같은 앞부분·뒷부분을 떼고 남은 뒤 글의 가운데. 글자(코드 포인트) 단위. */
export function insertedText(before: string, after: string): string {
  const a = [...before];
  const b = [...after];
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return b.slice(p, b.length - s).join("");
}

export const PASTE_PREVIEW_CHARS = 80;

export type TimelineItem =
  | { kind: "opened"; at: string }
  | { kind: "write"; from: string; to: string; delta: number }
  | { kind: "paste"; at: string; preview: string; more: boolean }
  | { kind: "ai"; at: string; outcome: string }
  | { kind: "away"; from: string; to: string | null }
  | { kind: "submitted"; at: string };

type Point =
  | { t: number; order: number; kind: "opened" | "submitted"; at: string }
  | { t: number; order: number; kind: "revision"; at: string; rev: ProcessRevision }
  | { t: number; order: number; kind: "ai"; at: string; outcome: string }
  | { t: number; order: number; kind: "away"; at: string; span: AwaySpan };

/** 소문항 하나의 작성 과정 (시간순). openedAt: 그 소문항이 열린 때(순서대로 풀기면 앞 소문항을 낸 때, 아니면 시작), lockedAt: 낸 때. */
export function buildTimeline(input: {
  answerId: number;
  subquestionId: number;
  openedAt: string | null;
  lockedAt: string | null;
  revisions: readonly ProcessRevision[];
  turns: readonly ProcessTurn[];
  away: readonly AwaySpan[];
}): TimelineItem[] {
  const points: Point[] = [];
  const at = (s: string) => ({ t: Date.parse(s), at: s });
  if (input.openedAt) points.push({ ...at(input.openedAt), order: 0, kind: "opened" });
  for (const rev of input.revisions.filter((r) => r.answerId === input.answerId)) points.push({ ...at(rev.createdAt), order: 2, kind: "revision", rev });
  for (const turn of input.turns.filter((x) => x.answerId === input.answerId)) points.push({ ...at(turn.createdAt), order: 1, kind: "ai", outcome: turn.outcome });
  for (const span of input.away.filter((s) => s.stage === "in_progress" && s.subquestionId === input.subquestionId)) {
    points.push({ ...at(span.leftAt), order: 1, kind: "away", span });
  }
  if (input.lockedAt) points.push({ ...at(input.lockedAt), order: 3, kind: "submitted" });
  // 같은 시각이면 열림 → AI·벗어남 → 저장 → 낸 시각. 저장끼리는 줄 번호 순.
  points.sort((a, b) => a.t - b.t || a.order - b.order || (a.kind === "revision" && b.kind === "revision" ? a.rev.id - b.rev.id : 0));

  const out: TimelineItem[] = [];
  let prevBody = "";
  let group: { from: string; to: string; base: string; last: string } | null = null;
  const flush = () => {
    if (group) out.push({ kind: "write", from: group.from, to: group.to, delta: chars(group.last) - chars(group.base) });
    group = null;
  };
  for (const p of points) {
    if (p.kind === "revision") {
      if (p.rev.pasted) {
        flush();
        const inserted = insertedText(prevBody, p.rev.body);
        out.push({ kind: "paste", at: p.at, preview: [...inserted].slice(0, PASTE_PREVIEW_CHARS).join(""), more: chars(inserted) > PASTE_PREVIEW_CHARS });
      } else if (group) {
        group.to = p.at;
        group.last = p.rev.body;
      } else {
        group = { from: p.at, to: p.at, base: prevBody, last: p.rev.body };
      }
      prevBody = p.rev.body;
      continue;
    }
    flush();
    if (p.kind === "ai") out.push({ kind: "ai", at: p.at, outcome: p.outcome });
    else if (p.kind === "away") out.push({ kind: "away", from: p.span.leftAt, to: p.span.returnedAt });
    else out.push({ kind: p.kind, at: p.at });
  }
  flush();
  return out;
}

export type SubSummary = {
  ai: { answered: number; refused: number; failed: number };
  /** AI 답을 옮긴 문장 수와 그중 사람의 몫 문장 수 (하이라이트). */
  copied: number;
  copiedHuman: number;
  pastes: number;
  away: number;
};

/** 응시 요약 표의 한 줄 (소문항 하나). */
export function subSummary(input: {
  answerId: number;
  subquestionId: number;
  turns: readonly ProcessTurn[];
  revisions: readonly ProcessRevision[];
  away: readonly AwaySpan[];
  sentences: readonly { copiedTurns: readonly number[]; humanPart: boolean | null }[];
}): SubSummary {
  const turns = input.turns.filter((t) => t.answerId === input.answerId);
  const copied = input.sentences.filter((s) => s.copiedTurns.length > 0);
  return {
    ai: {
      answered: turns.filter((t) => t.outcome === "answered").length,
      refused: turns.filter((t) => t.outcome === "refused").length,
      failed: turns.filter((t) => t.outcome === "failed").length,
    },
    copied: copied.length,
    copiedHuman: copied.filter((s) => s.humanPart === true).length,
    pastes: input.revisions.filter((r) => r.answerId === input.answerId && r.pasted).length,
    away: input.away.filter((s) => s.stage === "in_progress" && s.subquestionId === input.subquestionId).length,
  };
}
