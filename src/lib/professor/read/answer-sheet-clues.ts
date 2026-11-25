import "server-only";

import type { FollowupKind } from "../../db-enums";
import { latestByKey } from "../../latest";
import type { ProfessorClient } from "../../supabase/professor";
import { must } from "../../supabase/must";
import {
  buildAnswerSignals,
  latestRoundsVerdict,
  roundMismatchSentences,
  tallyAttempt,
  verdictRows,
  type AnswerSignals,
  type PageRef,
  type RoundsVerdict,
  type VerdictTally,
} from "../signals-core";

// 답안지의 단서 (AI 대화·확인 질문과 답변·확인 답 일치·하이라이트). answer-sheet.ts가 단서를 열 때만 부른다.
// 확인 질문은 두 가지 모양이 있다.
//   예전 응시(11.25 전): 답안 칸마다 1개 (followup_questions·followup_verdicts) → SheetClues.followup
//   회차 응시(11.25부터): 시험 전체 3회 (followup_rounds·followup_attempt_verdicts) → SheetRounds

/** 답안 한 칸의 단서: 시험 AI 대화(오래된 것부터), 확인 질문·답변, 확인 답 일치와 하이라이트 (signals-core). */
export type SheetClues = {
  aiTurns: { question: string; outcome: string; reason: string | null; reply: string | null; reported: boolean; citedPages: PageRef[]; createdAt: string }[];
  followup: { kind: FollowupKind; question: string; quoted: string | null; answer: string | null } | null;
  /** 회차 응시: 이 칸의 문장을 인용했고 판정이 어긋났다고 짚은 회차 (물결 밑줄 문장의 근거). 예전 응시면 비어 있다. */
  mismatchRounds: { round: number; sentencePosition: number; question: string; answer: string | null; reason: string }[];
  signals: AnswerSignals;
};

/** 회차 응시의 확인 질문 (시험 전체 3회). 회차 순. 판정은 응시에 한 번 (가장 최근 줄), 아직 없으면 null. */
export type SheetRounds = {
  rounds: {
    round: number;
    /** 인용한 문장이 있는 소문항 (답안지의 그 소문항으로 가는 고리). */
    subquestionId: number;
    kind: FollowupKind;
    question: string;
    /** 인용한 답안 문장. 공통 질문으로 낸 회차면 null. */
    quoted: string | null;
    answer: string | null;
  }[];
  verdict: RoundsVerdict | null;
};

export type RubricRef = { id: number; position: number; name: string; description: string; relatedPages: PageRef[] };

/** 쪽 목록 jsonb ([{material_id, page}]). 모양이 다른 줄은 버린다. */
export function pageRefs(v: unknown): PageRef[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((p) =>
    p && typeof p === "object" && Number.isSafeInteger((p as PageRef).material_id) && Number.isSafeInteger((p as PageRef).page)
      ? [{ material_id: (p as PageRef).material_id, page: (p as PageRef).page }]
      : [],
  );
}

/** 단서 재료를 한 번에 읽는다 (칸마다 따로 읽지 않는다). */
async function readClueRows(db: ProfessorClient, attemptId: number, ids: number[]) {
  const [turns, followups, followupAnswers, sentences, runs, rounds, roundVerdicts] = await Promise.all([
    db.from("ai_turns").select("id, answer_id, question, outcome, reason, reply, cited_pages, created_at, ai_refusal_reports (ai_turn_id)").in("answer_id", ids).order("id"),
    db
      .from("followup_questions")
      .select("answer_id, kind, body, sentence_id, sentences!followup_questions_sentence_id_answer_id_fkey (body), followup_verdicts (id, verdict, reason)")
      .in("answer_id", ids),
    // 확인 답변 = 확인 질문 칸(예전) 또는 회차(followup_round_id)의 가장 최근 줄. 자동 저장 줄이 적어 한 번에 받아 고른다.
    db.from("answer_revisions").select("id, answer_id, followup_round_id, body").in("answer_id", ids).eq("is_followup", true),
    // 하이라이트는 제출한 답안 문장(확인 답변 문장 말고)에만 붙는다.
    db.from("sentences").select("id, answer_id, position, body, is_human_part, highlights (rubric_item_id, ai_turn_id)").in("answer_id", ids).eq("is_followup", false),
    db.from("highlight_runs").select("answer_id").in("answer_id", ids),
    db
      .from("followup_rounds")
      .select("id, round, answer_id, kind, body, sentence_id, sentences!followup_rounds_sentence_id_answer_id_fkey (body)")
      .eq("attempt_id", attemptId)
      .order("round"),
    db.from("followup_attempt_verdicts").select("id, verdict, reason, mismatch_rounds").eq("attempt_id", attemptId),
  ]);
  return {
    turns: must(turns),
    followups: must(followups),
    followupAnswers: must(followupAnswers),
    sentences: must(sentences),
    runs: must(runs),
    rounds: must(rounds),
    roundVerdicts: must(roundVerdicts),
  };
}

export async function loadClues(
  db: ProfessorClient,
  attemptId: number,
  answers: { id: number; subquestion_id: number }[],
  rubricBySub: Map<number, RubricRef[]>,
): Promise<{ bySubquestion: Map<number, SheetClues>; tally: VerdictTally; rounds: SheetRounds | null }> {
  const ids = answers.map((a) => a.id);
  if (ids.length === 0) return { bySubquestion: new Map(), tally: tallyAttempt([]), rounds: null };
  const { turns, followups, followupAnswers, sentences, runs, rounds, roundVerdicts } = await readClueRows(db, attemptId, ids);

  const lastAnswer = latestByKey(
    followupAnswers.filter((r) => r.followup_round_id === null),
    (r) => r.answer_id,
  );
  const lastRoundAnswer = latestByKey(
    followupAnswers.filter((r) => r.followup_round_id !== null),
    (r) => r.followup_round_id!,
  );
  const roundsVerdict = latestRoundsVerdict(roundVerdicts);
  const mismatchSentences = roundMismatchSentences(
    rounds.map((r) => ({ round: r.round, sentenceId: r.sentence_id })),
    roundsVerdict,
  );
  const subOf = new Map(answers.map((a) => [a.id, a.subquestion_id]));
  const made = new Set(runs.map((r) => r.answer_id));
  const bySubquestion = new Map<number, SheetClues>();
  const verdictSets: Parameters<typeof tallyAttempt>[0][number][] = [];
  for (const a of answers) {
    const f = followups.find((x) => x.answer_id === a.id);
    const quoted = f?.sentences as unknown as { body: string } | null | undefined;
    const myTurns = turns.filter((t) => t.answer_id === a.id);
    const mySentences = sentences.filter((x) => x.answer_id === a.id);
    const verdicts = f ? verdictRows(f.followup_verdicts) : [];
    if (f) verdictSets.push({ verdicts });
    bySubquestion.set(a.subquestion_id, {
      aiTurns: myTurns.map((t) => ({
        question: t.question,
        outcome: t.outcome,
        reason: t.reason,
        reply: t.reply,
        reported: t.ai_refusal_reports !== null,
        citedPages: pageRefs(t.cited_pages),
        createdAt: t.created_at,
      })),
      followup: f ? { kind: f.kind, question: f.body, quoted: quoted?.body ?? null, answer: lastAnswer.get(a.id)?.body ?? null } : null,
      mismatchRounds: rounds.flatMap((r) => {
        const at = mySentences.find((x) => x.id === r.sentence_id);
        if (r.answer_id !== a.id || !at || !roundsVerdict || !mismatchSentences.has(at.id) || !roundsVerdict.mismatchRounds.includes(r.round)) return [];
        return [{ round: r.round, sentencePosition: at.position, question: r.body, answer: lastRoundAnswer.get(r.id)?.body ?? null, reason: roundsVerdict.reason }];
      }),
      signals: buildAnswerSignals({
        sentences: mySentences.map((x) => ({ id: x.id, position: x.position, body: x.body, isHumanPart: x.is_human_part })),
        highlights: mySentences.flatMap((x) => x.highlights.map((h) => ({ sentenceId: x.id, rubricItemId: h.rubric_item_id, aiTurnId: h.ai_turn_id }))),
        highlightsMade: made.has(a.id),
        rubric: rubricBySub.get(a.subquestion_id) ?? [],
        aiTurnIds: myTurns.map((t) => t.id),
        followup: f ? { quotedSentenceId: f.sentence_id, verdicts } : null,
        mismatchSentenceIds: mismatchSentences,
      }),
    });
  }
  const sheetRounds: SheetRounds | null =
    rounds.length === 0
      ? null
      : {
          rounds: rounds.map((r) => ({
            round: r.round,
            subquestionId: subOf.get(r.answer_id)!,
            kind: r.kind,
            question: r.body,
            quoted: (r.sentences as unknown as { body: string } | null)?.body ?? null,
            answer: lastRoundAnswer.get(r.id)?.body ?? null,
          })),
          verdict: roundsVerdict,
        };
  return { bySubquestion, tally: tallyAttempt(verdictSets), rounds: sheetRounds };
}
