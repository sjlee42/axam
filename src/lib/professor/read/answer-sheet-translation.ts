import "server-only";

import { uniqueTerms, type TermPair } from "../../glossary";
import { latestById } from "../../latest";
import type { ProfessorClient } from "../../supabase/professor";
import { must } from "../../supabase/must";

// 답안지의 원문·한국어 번역 (C-5-5, 외국어 응시만). answer-sheet.ts가 부른다.

/** 문장 하나: 학생이 쓴 원문, 가장 최근 AI 번역(없으면 null), 번역 확인 줄(뜻이 달라졌다고 본 문장만). */
export type SheetSentence = {
  /** sentences.id ([다시 번역]이 가리킨다). */
  sentenceId: number;
  position: number;
  original: string;
  ko: string | null;
  /** ko보다 앞선 번역 (오래된 것부터). [다시 번역]을 했으면 처음 번역이 여기 있다. */
  earlierKo: string[];
  check: { backTranslation: string; agrees: boolean | null; memo: string | null; memoKo: string | null } | null;
};

export type SheetTranslation = {
  /** 소문항 번호 → 답안 문장과 확인 답변 문장. 확인 답변은 단서가 닫혀 있으면 null (단서와 같이 연다). */
  bySubquestion: Map<number, { answer: SheetSentence[]; followup: SheetSentence[] | null; answerTerms: TermPair[]; followupTerms: TermPair[] | null }>;
  /** 번역이 없는 문장 수 ([번역 만들기]를 보일지). 단서가 닫혀 있어도 확인 답변 문장까지 센다. */
  missing: number;
};

type SentenceRow = {
  id: number;
  answer_id: number;
  is_followup: boolean;
  position: number;
  body: string;
  sentence_translations: { id: number; body: string }[];
  translation_checks: { back_translation: string; agrees: boolean | null; memo: string | null; memo_ko: string | null } | null;
};

function toSheetSentence(r: SentenceRow): SheetSentence {
  const c = r.translation_checks;
  const ko = latestById(r.sentence_translations);
  return {
    sentenceId: r.id,
    position: r.position,
    original: r.body,
    ko: ko?.body ?? null,
    earlierKo: r.sentence_translations.filter((t) => t.id !== ko?.id).sort((x, y) => x.id - y.id).map((t) => t.body),
    check: c ? { backTranslation: c.back_translation, agrees: c.agrees, memo: c.memo, memoKo: c.memo_ko } : null,
  };
}

export async function loadTranslation(db: ProfessorClient, answers: { id: number; subquestion_id: number }[], withFollowup: boolean): Promise<SheetTranslation> {
  const ids = answers.map((a) => a.id);
  const out: SheetTranslation = { bySubquestion: new Map(), missing: 0 };
  if (ids.length === 0) return out;
  const data = must(
    await db
      .from("sentences")
      .select("id, answer_id, is_followup, position, body, sentence_translations (id, body), translation_checks (back_translation, agrees, memo, memo_ko)")
      .in("answer_id", ids)
      .order("position"),
  );
  const terms = must(await db.from("translation_terms").select("id, answer_id, is_followup, source, ko").in("answer_id", ids).order("id"));
  const termsOf = (answerId: number, isFollowup: boolean) =>
    uniqueTerms(terms.filter((t) => t.answer_id === answerId && t.is_followup === isFollowup).map((t) => ({ source: t.source, ko: t.ko })));
  for (const a of answers) {
    const rows = data.filter((r) => r.answer_id === a.id);
    const answer = rows.filter((r) => !r.is_followup).map(toSheetSentence);
    const followup = rows.filter((r) => r.is_followup).map(toSheetSentence);
    out.missing += [...answer, ...followup].filter((x) => x.ko === null).length;
    out.bySubquestion.set(a.subquestion_id, {
      answer,
      followup: withFollowup ? followup : null,
      answerTerms: termsOf(a.id, false),
      followupTerms: withFollowup ? termsOf(a.id, true) : null,
    });
  }
  return out;
}
