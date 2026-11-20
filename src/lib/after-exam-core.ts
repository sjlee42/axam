// 시험 뒤 일괄 처리: 완료된 응시 하나의 확인 답 일치 판정과 답안지 하이라이트 (FRD 9절, 구현순서 C-5 4·6).
// 일괄 스크립트(scripts/after_exam.ts)가 응시마다 부른다. next/*·server-only에 기대지 않는다. DB는 repo, AI는 deps로 받는다.
//
// 확인 답 일치 (확인 질문 하나에 한 번, judgeFollowupAnswer)
//   * 판정 줄이 이미 있는 질문은 건너뛴다. 실패하면 줄을 남기지 않는다 → 다음에 다시 돌리면 그 질문만 다시 한다.
//   * 확인 답변은 가장 최근 확인 답 줄의 글이다 (없으면 빈 글 → "답 없음"). 외국어 응시도 원문 그대로 넘긴다.
//   * 인용 문장은 followup_questions.sentence_id의 문장 번호. 공통 질문이면 null.
// 하이라이트 (답안 칸 하나에 한 번)
//   * 기준 관련 문장과 사람의 몫: classifySentences (Claude). AI 답변을 옮긴 문장: findCopiedSentences (글자 유사도).
//   * 사람의 몫 표시(sentences.is_human_part)는 비어 있는 문장만 채운다 (확인 질문 생성이 실패한 칸). 적힌 값은 바꾸지 않는다.
//   * 칸의 하이라이트는 save_answer_highlights로 한 번에 적는다. 하이라이트가 없는 칸도 "만듦"으로 남는다 (highlight_runs).
//     이미 만든 칸은 건너뛴다. 분류가 실패한 칸은 아무것도 적지 않는다 → 다시 돌리면 그 칸만 다시 한다.
//   * 답안지를 연 응시(채점 기록·점수)에는 DB가 쓰기를 막는다. 일괄 처리는 채점 전에 끝낸다.
// AI 장애는 판정이 아니므로 같은 일을 두 번까지 부른다. 질문·칸끼리는 동시에 돈다.
import type { AiCallScope } from "./ai/claude";
import { findCopiedSentences, type ClassifyInput, type ClassifyResult } from "./exam-ai/highlight";
import type { FollowupKind } from "./exam-ai/followup";
import type { Bundle, BundleRules } from "./exam-ai/judge";
import type { ExamAiPrompt } from "./exam-ai/prompt";
import type { Verdict, VerdictInput, VerdictResult } from "./exam-ai/verdict";
import type { Database } from "./supabase/database.types";

type ExamLanguage = Database["public"]["Enums"]["exam_language"];
type AttemptStatus = Database["public"]["Enums"]["attempt_status"];

export type AfterExamAnswer = {
  answerId: number;
  bundle: Bundle | null;
  passage: string;
  subquestionPrompt: string;
  /** 제출한 답안의 문장 (확인 답변 문장 제외), 순서대로. */
  sentences: { id: number; position: number; body: string; isHumanPart: boolean | null }[];
  /** 같은 칸에서 시험 AI가 답한 대화 (answered만). */
  aiReplies: { turnId: number; reply: string }[];
  /** 이 소문항의 채점 기준 항목. */
  rubric: { id: number; position: number; name: string; description: string }[];
  /** 이 칸의 하이라이트를 이미 만들었는지 (highlight_runs). */
  highlighted: boolean;
  /** 이 칸의 확인 질문. 없으면 null. */
  question: { id: number; kind: FollowupKind; body: string; quoteSentenceId: number | null; judged: boolean } | null;
  /** 가장 최근 확인 답 글. 없으면 빈 글. */
  reply: string;
};

export type AfterExamAttempt = {
  examId: number;
  status: AttemptStatus;
  language: ExamLanguage | null;
  rules: Record<Bundle, BundleRules>;
  answers: AfterExamAnswer[];
};

export type AfterExamRepo = {
  /** 응시가 없으면 null. */
  load(attemptId: number): Promise<AfterExamAttempt | null>;
  insertVerdict(row: { questionId: number; verdict: Verdict; reason: string }): Promise<void>;
  /** 비어 있는 사람의 몫 표시만 적는다 (한 번 적히면 고정). */
  markHumanParts(rows: { sentenceId: number; isHumanPart: boolean }[]): Promise<void>;
  /** 칸의 하이라이트를 한 번에 적는다 (save_answer_highlights). */
  saveHighlights(answerId: number, rubric: { sentenceId: number; rubricItemId: number }[], copies: { sentenceId: number; aiTurnId: number }[]): Promise<void>;
};

export type AfterExamDeps = {
  prompts: { verdict: ExamAiPrompt; highlight: ExamAiPrompt };
  judge: (input: VerdictInput, scope: AiCallScope) => Promise<VerdictResult>;
  classify: (input: ClassifyInput, scope: AiCallScope) => Promise<ClassifyResult>;
  /** 옮긴 문장 유사도 기준값. 없으면 highlight.ts의 COPY_THRESHOLD. */
  copyThreshold?: number;
};

export type Tally = { done: number; skipped: number; failed: number };

export type AfterExamResult =
  | { ok: false; reason: "not_found" | "not_completed" }
  | { ok: true; verdicts: Tally; highlights: Tally };

/** 같은 일을 두 번까지 부른다 (장애는 판정이 아니다). */
const TRIES = 2;

async function retry<T extends { outcome: string }>(run: () => Promise<T>): Promise<T> {
  let last = await run();
  for (let i = 1; i < TRIES && last.outcome === "failed"; i++) last = await run();
  return last;
}

export async function processAttemptCore(attemptId: number, repo: AfterExamRepo, deps: AfterExamDeps): Promise<AfterExamResult> {
  const attempt = await repo.load(attemptId);
  if (!attempt) return { ok: false, reason: "not_found" };
  // 답안과 확인 답이 더 바뀌지 않는 응시만 (번역 확인 중이면 아직 아니다)
  if (attempt.status !== "completed" || attempt.language === null) return { ok: false, reason: "not_completed" };
  const language = attempt.language;

  const verdicts: Tally = { done: 0, skipped: 0, failed: 0 };
  const highlights: Tally = { done: 0, skipped: 0, failed: 0 };
  const count = (t: Tally, k: keyof Tally) => {
    t[k]++;
  };

  const verdictScope: AiCallScope = { purpose: "followup_verdict", examId: attempt.examId, attemptId };
  const highlightScope: AiCallScope = { purpose: "highlight", examId: attempt.examId, attemptId };

  const judgeOne = async (a: AfterExamAnswer) => {
    const q = a.question;
    if (!q) return;
    if (q.judged) return count(verdicts, "skipped");
    const quote = q.quoteSentenceId === null ? null : a.sentences.find((s) => s.id === q.quoteSentenceId);
    // 인용 문장이 이 칸의 답안 문장에 없으면 판정할 대상이 없다 (잘못된 줄. 다시 돌려도 같으므로 실패로 센다)
    if (quote === undefined) return count(verdicts, "failed");
    const result = await retry(() =>
      deps.judge(
        {
          prompt: deps.prompts.verdict,
          kind: q.kind,
          language,
          passage: a.passage,
          subquestionPrompt: a.subquestionPrompt,
          sentences: a.sentences.map((s) => ({ position: s.position, body: s.body })),
          quotePosition: quote === null ? null : quote.position,
          question: q.body,
          reply: a.reply,
        },
        verdictScope,
      ),
    );
    if (result.outcome === "failed") return count(verdicts, "failed");
    await repo.insertVerdict({ questionId: q.id, verdict: result.verdict, reason: result.reason });
    count(verdicts, "done");
  };

  const highlightOne = async (a: AfterExamAnswer) => {
    if (a.highlighted) return count(highlights, "skipped");
    if (a.sentences.length === 0) {
      await repo.saveHighlights(a.answerId, [], []);
      return count(highlights, "done");
    }
    const rule = a.bundle ? attempt.rules[a.bundle] : undefined;
    const result = await retry(() =>
      deps.classify(
        {
          prompt: deps.prompts.highlight,
          bundle: a.bundle,
          humanPart: a.bundle && a.bundle !== "A" ? (rule?.forbidden ?? []) : [],
          passage: a.passage,
          subquestionPrompt: a.subquestionPrompt,
          rubric: a.rubric.map((r) => ({ position: r.position, name: r.name, description: r.description })),
          sentences: a.sentences.map((s) => ({ position: s.position, body: s.body })),
        },
        highlightScope,
      ),
    );
    if (result.outcome === "failed") return count(highlights, "failed");

    const byPosition = new Map(a.sentences.map((s) => [s.position, s]));
    const rubricByPosition = new Map(a.rubric.map((r) => [r.position, r.id]));
    const unmarked = result.sentences
      .map((m) => ({ sentence: byPosition.get(m.position)!, isHumanPart: m.isHumanPart }))
      .filter((m) => m.sentence.isHumanPart === null)
      .map((m) => ({ sentenceId: m.sentence.id, isHumanPart: m.isHumanPart }));
    if (unmarked.length > 0) await repo.markHumanParts(unmarked);

    const rubricRows = result.sentences.flatMap((m) =>
      m.rubricItems.map((p) => ({ sentenceId: byPosition.get(m.position)!.id, rubricItemId: rubricByPosition.get(p)! })),
    );
    const copyRows = findCopiedSentences(
      a.sentences.map((s) => ({ position: s.position, body: s.body })),
      a.aiReplies,
      deps.copyThreshold,
    ).map((c) => ({ sentenceId: byPosition.get(c.position)!.id, aiTurnId: c.turnId }));
    await repo.saveHighlights(a.answerId, rubricRows, copyRows);
    count(highlights, "done");
  };

  await Promise.all(attempt.answers.flatMap((a) => [judgeOne(a), highlightOne(a)]));
  return { ok: true, verdicts, highlights };
}
