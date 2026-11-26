// 답안지의 신호: 확인 답 일치와 하이라이트 3종.
// next/*·server-only에 기대지 않는다. DB 읽기는 read/answer-sheet-clues.ts·read/exams.ts. 판정·하이라이트를 만드는 쪽은 시험 뒤 일괄 처리(after-exam-core)다.
//
// - 확인 답 일치는 확인 질문마다 가장 최근 판정 줄이다 (followup_verdicts는 쌓기만, 다시 돌리면 새 줄).
// - 기준 관련 문장·AI 답을 옮긴 문장은 highlights 표에서, "아직 만들어지지 않음"은 highlight_runs에 줄이 없는 칸이다.
// - 확인 답과 어긋나는 문장은 저장하지 않고 여기서 계산한다.
//     예전 응시(칸마다 1개): 확인 질문이 인용한 문장 + 그 질문의 가장 최근 판정이 "안 맞음".
//     회차 응시(11.25부터, 시험 전체 3회): 응시의 가장 최근 판정이 "안 맞음"이고, 그 판정이 짚은 회차(mismatch_rounds)가 인용한 문장.
// - 가장 먼저 볼 문장 = 어긋나는 문장이면서 AI 답을 옮긴 문장.
// - 진하게·옅게는 AI 옮김 표시에만 쓴다: 사람의 몫(sentences.is_human_part) 문장이면 진하게, 개념 설명이면 옅게.
// - 하이라이트는 늘 켠다. 교수가 답안지에서 잠깐 끄는 것은 화면에서만 한다 (signals.tsx).
import { tallyVerdicts, VERDICTS, type Verdict } from "../exam-ai/verdict";
import { latestById } from "../latest";

export type PageRef = { material_id: number; page: number };

/** DB의 판정 글(followup_verdicts.verdict, check로 네 값만)을 Verdict로. 다른 값이 오면 그 줄은 버린다. */
export function verdictRows<T extends { verdict: string }>(rows: readonly T[]): (Omit<T, "verdict"> & { verdict: Verdict })[] {
  return rows.flatMap((r) => ((VERDICTS as readonly string[]).includes(r.verdict) ? [{ ...r, verdict: r.verdict as Verdict }] : []));
}

export type AnswerSignalSource = {
  /** 제출한 답안 문장 (확인 답변 문장 제외). */
  sentences: { id: number; position: number; body: string; isHumanPart: boolean | null }[];
  /** 이 칸 문장의 하이라이트 줄. 기준 항목 또는 AI 대화 중 하나만 있다 (DB check). */
  highlights: { sentenceId: number; rubricItemId: number | null; aiTurnId: number | null }[];
  /** 이 칸의 하이라이트를 만들었는지 (highlight_runs). */
  highlightsMade: boolean;
  /** 이 소문항의 채점 기준 항목. */
  rubric: { id: number; position: number; name: string; description: string; relatedPages: PageRef[] }[];
  /** 이 칸의 시험 AI 대화 번호, 화면에 보이는 순서(오래된 것부터)대로. */
  aiTurnIds: number[];
  /** 이 칸의 예전 확인 질문. 인용 문장이 없으면(공통 질문) quotedSentenceId는 null. 회차 응시면 null. */
  followup: { quotedSentenceId: number | null; verdicts: { id: number; verdict: Verdict; reason: string }[] } | null;
  /** 회차 응시: 어긋난 회차가 인용한 이 칸의 문장 (roundMismatchSentences). 예전 응시면 비어 있다. */
  mismatchSentenceIds?: ReadonlySet<number>;
};

export type HighlightState = "made" | "not_made";

export type SentenceSignal = {
  position: number;
  body: string;
  /** 관련된 채점 기준 항목 (기준 순서). 충족 여부는 없다. */
  rubric: { name: string; description: string; relatedPages: PageRef[] }[];
  /** 관련된 기준 항목의 자리 (기준을 position 순으로 놓았을 때 0부터). 답안지의 기준 카드를 누르면 이 문장을 칠한다. */
  rubricIndex: number[];
  /** 옮긴 것으로 보이는 시험 AI 대화의 화면 번호 (1부터, aiTurnIds 순서). */
  copiedTurns: number[];
  /** 확인 답과 어긋나는 문장 (인용 + 가장 최근 판정 "안 맞음"). */
  mismatch: boolean;
  /** 가장 먼저 볼 문장 (어긋남 + AI 옮김). */
  firstLook: boolean;
  /** 사람의 몫 문장이면 true (AI 옮김을 진하게). 아직 나누지 않았으면 null. */
  humanPart: boolean | null;
};

export type AnswerSignals = {
  /** 가장 최근 판정. 확인 질문이 없거나 아직 판정하지 않았으면 null. */
  verdict: { verdict: Verdict; reason: string } | null;
  hasFollowup: boolean;
  highlights: HighlightState;
  /** 문장 순서대로. 숨김이면 표시는 모두 비어 있다. */
  sentences: SentenceSignal[];
};

const byPosition = (a: { position: number; id: number }, b: { position: number; id: number }) => a.position - b.position || a.id - b.id;

export function buildAnswerSignals(src: AnswerSignalSource): AnswerSignals {
  const latest = src.followup ? latestById(src.followup.verdicts) : undefined;
  const verdict = latest ? { verdict: latest.verdict, reason: latest.reason } : null;
  const state: HighlightState = src.highlightsMade ? "made" : "not_made";
  const rubric = [...src.rubric].sort(byPosition);
  const rubricOrder = new Map(rubric.map((r, i) => [r.id, i]));
  const turnNumber = new Map(src.aiTurnIds.map((id, i) => [id, i + 1]));

  const sentences = [...src.sentences].sort(byPosition).map((s): SentenceSignal => {
    const rows = state === "made" ? src.highlights.filter((h) => h.sentenceId === s.id) : [];
    const items = [...new Set(rows.flatMap((h) => (h.rubricItemId !== null && rubricOrder.has(h.rubricItemId) ? [rubricOrder.get(h.rubricItemId)!] : [])))].sort((a, b) => a - b);
    const copiedTurns = [...new Set(rows.flatMap((h) => (h.aiTurnId !== null && turnNumber.has(h.aiTurnId) ? [turnNumber.get(h.aiTurnId)!] : [])))].sort((a, b) => a - b);
    const mismatch = (verdict?.verdict === "mismatch" && src.followup?.quotedSentenceId === s.id) || (src.mismatchSentenceIds?.has(s.id) ?? false);
    return {
      position: s.position,
      body: s.body,
      rubric: items.map((i) => ({ name: rubric[i].name, description: rubric[i].description, relatedPages: rubric[i].relatedPages })),
      rubricIndex: items,
      copiedTurns,
      mismatch,
      firstLook: mismatch && copiedTurns.length > 0,
      humanPart: s.isHumanPart,
    };
  });
  return { verdict, hasFollowup: src.followup !== null, highlights: state, sentences };
}

export type LegendKind = "copied_strong" | "copied_light" | "mismatch" | "first_look";

/**
 * 답안지 범례에 넣을 종류: 하이라이트를 만든 칸에서 실제로 칠한 것만 (화면 칠하기 markClass와 같은 나눔: 사람의 몫이면 진하게, 아니면 옅게).
 * 칠한 것이 없으면 빈 배열 (범례를 숨긴다). 순서는 고정.
 */
export function legendKinds(answers: readonly Pick<AnswerSignals, "highlights" | "sentences">[]): LegendKind[] {
  const shown = answers.filter((a) => a.highlights === "made").flatMap((a) => a.sentences);
  const has: Record<LegendKind, boolean> = {
    copied_strong: shown.some((s) => s.copiedTurns.length > 0 && s.humanPart === true),
    copied_light: shown.some((s) => s.copiedTurns.length > 0 && s.humanPart !== true),
    mismatch: shown.some((s) => s.mismatch),
    first_look: shown.some((s) => s.firstLook),
  };
  return (["copied_strong", "copied_light", "mismatch", "first_look"] as const).filter((k) => has[k]);
}

export type VerdictTally = Record<Verdict, number> & { /** 확인 질문은 있는데 아직 판정이 없는 수. */ unjudged: number };

/** 응시 하나의 확인 답 일치 네 칸 개수 (가장 최근 판정만, tallyVerdicts). 백분율은 내지 않는다. */
export function tallyAttempt(followups: readonly { verdicts: readonly { id: number; verdict: Verdict }[] }[]): VerdictTally {
  const latest = followups.map((f) => latestById(f.verdicts));
  const judged = latest.flatMap((v) => (v ? [v.verdict] : []));
  return { ...tallyVerdicts(judged), unjudged: latest.length - judged.length };
}

// ── 회차 응시 (시험 전체 3회) ──

export type RoundsVerdict = { verdict: Verdict; reason: string; mismatchRounds: number[] };

/** 응시의 가장 최근 회차 판정 줄. 없으면 null. 판정 글이 네 값이 아니면 그 줄은 버린다. */
export function latestRoundsVerdict(rows: readonly { id: number; verdict: string; reason: string; mismatch_rounds: number[] }[]): RoundsVerdict | null {
  const v = latestById(verdictRows(rows));
  return v ? { verdict: v.verdict, reason: v.reason, mismatchRounds: [...v.mismatch_rounds].sort((a, b) => a - b) } : null;
}

/**
 * 어긋난 회차가 인용한 문장 (sentences.id). 예전 응시와 같이 판정이 "안 맞음"일 때만 물결 밑줄을 친다
 * (일부 맞음의 회차는 모자람·답 없음일 수 있어 "확인 답과 어긋남"이라 할 수 없다. 회차 번호는 답안지 상자에 보인다).
 * 공통 질문 회차는 인용 문장이 없다.
 */
export function roundMismatchSentences(rounds: readonly { round: number; sentenceId: number | null }[], verdict: RoundsVerdict | null): Set<number> {
  if (!verdict || verdict.verdict !== "mismatch") return new Set();
  const marked = new Set(verdict.mismatchRounds);
  return new Set(rounds.flatMap((r) => (marked.has(r.round) && r.sentenceId !== null ? [r.sentenceId] : [])));
}

/**
 * 학생 목록의 확인 답 일치. 회차 응시는 판정 배지 하나(rounds: 판정, 아직 없으면 "unjudged"),
 * 예전 응시는 지금처럼 네 칸 개수(verdicts). 회차가 없는 응시는 rounds가 null.
 */
export type RosterSignals = { verdicts: VerdictTally; rounds: Verdict | "unjudged" | null; refused: number; reported: number };

/** 학생 목록 한 줄의 신호 개수: 확인 답 일치 네 칸, 거절된 질문, AI 거절 신고. AI 옮김 문장 수는 세지 않는다. */
export function rosterSignals(input: {
  followups: readonly { verdicts: readonly { id: number; verdict: Verdict }[] }[];
  /** 회차 응시면 응시의 회차 판정 줄들, 예전 응시면 null. */
  rounds?: readonly { id: number; verdict: Verdict }[] | null;
  turns: readonly { outcome: string; reported: boolean }[];
}): RosterSignals {
  const roundsLatest = input.rounds ? latestById(input.rounds) : undefined;
  return {
    verdicts: tallyAttempt(input.followups),
    rounds: input.rounds ? (roundsLatest?.verdict ?? "unjudged") : null,
    refused: input.turns.filter((t) => t.outcome === "refused").length,
    reported: input.turns.filter((t) => t.reported).length,
  };
}

/**
 * 제출한 글을 문장 조각으로 나눈다 (하이라이트를 원문 줄바꿈 그대로 칠하려고). 문장은 원문을 순서대로 자른 것이라(sentences.ts)
 * 앞에서부터 찾으면 이어진다. 문장 사이 공백·줄바꿈은 position null 조각이다. 맞춰지지 않으면 null (부르는 쪽은 문장만 이어 보인다).
 */
export function segmentAnswer(body: string, sentences: readonly { position: number; body: string }[]): { text: string; position: number | null }[] | null {
  const out: { text: string; position: number | null }[] = [];
  let cursor = 0;
  for (const s of [...sentences].sort((a, b) => a.position - b.position)) {
    const at = body.indexOf(s.body, cursor);
    if (at < 0 || body.slice(cursor, at).trim() !== "") return null;
    if (at > cursor) out.push({ text: body.slice(cursor, at), position: null });
    out.push({ text: s.body, position: s.position });
    cursor = at + s.body.length;
  }
  if (body.slice(cursor).trim() !== "") return null;
  if (cursor < body.length) out.push({ text: body.slice(cursor), position: null });
  return out;
}
