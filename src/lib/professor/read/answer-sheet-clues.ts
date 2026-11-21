import "server-only";

import type { FollowupKind } from "../../db-enums";
import { latestByKey } from "../../latest";
import type { ProfessorClient } from "../../supabase/professor";
import { must } from "../../supabase/must";
import { buildAnswerSignals, tallyAttempt, verdictRows, type AnswerSignals, type PageRef, type VerdictTally } from "../signals-core";

// 답안지의 단서 (AI 대화·확인 질문과 답변·확인 답 일치·하이라이트). answer-sheet.ts가 단서를 열 때만 부른다.

/** 답안 한 칸의 단서: 시험 AI 대화(오래된 것부터), 확인 질문·답변, 확인 답 일치와 하이라이트 (signals-core). */
export type SheetClues = {
  aiTurns: { question: string; outcome: string; reason: string | null; reply: string | null; reported: boolean; citedPages: PageRef[] }[];
  followup: { kind: FollowupKind; question: string; quoted: string | null; answer: string | null } | null;
  signals: AnswerSignals;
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
async function readClueRows(db: ProfessorClient, ids: number[]) {
  const [turns, followups, followupAnswers, sentences, runs] = await Promise.all([
    db.from("ai_turns").select("id, answer_id, question, outcome, reason, reply, cited_pages, ai_refusal_reports (ai_turn_id)").in("answer_id", ids).order("id"),
    db
      .from("followup_questions")
      .select("answer_id, kind, body, sentence_id, sentences!followup_questions_sentence_id_answer_id_fkey (body), followup_verdicts (id, verdict, reason)")
      .in("answer_id", ids),
    // 확인 답변 = 확인 질문 칸의 가장 최근 줄. 칸마다 한 줄이면 되지만 자동 저장 줄이 적어(10분) 한 번에 받아 고른다.
    db.from("answer_revisions").select("id, answer_id, body").in("answer_id", ids).eq("is_followup", true),
    // 하이라이트는 제출한 답안 문장(확인 답변 문장 말고)에만 붙는다.
    db.from("sentences").select("id, answer_id, position, body, is_human_part, highlights (rubric_item_id, ai_turn_id)").in("answer_id", ids).eq("is_followup", false),
    db.from("highlight_runs").select("answer_id").in("answer_id", ids),
  ]);
  return { turns: must(turns), followups: must(followups), followupAnswers: must(followupAnswers), sentences: must(sentences), runs: must(runs) };
}

export async function loadClues(
  db: ProfessorClient,
  answers: { id: number; subquestion_id: number }[],
  rubricBySub: Map<number, RubricRef[]>,
  highlightsOn: boolean | null,
): Promise<{ bySubquestion: Map<number, SheetClues>; tally: VerdictTally }> {
  const ids = answers.map((a) => a.id);
  if (ids.length === 0) return { bySubquestion: new Map(), tally: tallyAttempt([]) };
  const { turns, followups, followupAnswers, sentences, runs } = await readClueRows(db, ids);

  const lastAnswer = latestByKey(followupAnswers, (r) => r.answer_id);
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
      })),
      followup: f ? { kind: f.kind, question: f.body, quoted: quoted?.body ?? null, answer: lastAnswer.get(a.id)?.body ?? null } : null,
      signals: buildAnswerSignals(
        {
          sentences: mySentences.map((x) => ({ id: x.id, position: x.position, body: x.body, isHumanPart: x.is_human_part })),
          highlights: mySentences.flatMap((x) => x.highlights.map((h) => ({ sentenceId: x.id, rubricItemId: h.rubric_item_id, aiTurnId: h.ai_turn_id }))),
          highlightsMade: made.has(a.id),
          rubric: rubricBySub.get(a.subquestion_id) ?? [],
          aiTurnIds: myTurns.map((t) => t.id),
          followup: f ? { quotedSentenceId: f.sentence_id, verdicts } : null,
        },
        highlightsOn,
      ),
    });
  }
  return { bySubquestion, tally: tallyAttempt(verdictSets) };
}
