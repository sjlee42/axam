// 시험 뒤 일괄 처리: 완료된 응시 하나의 확인 답 일치 판정과 답안지 하이라이트.
// 일괄 스크립트(scripts/after_exam.ts)가 응시마다 부른다. next/*·server-only에 기대지 않는다. DB는 repo, AI는 deps로 받는다.
//
// 확인 답 일치 (11.25부터: 응시 하나에 한 번, 3회 문답 전체를 judgeFollowupRounds)
//   * 회차가 있는 응시: 판정 줄(followup_attempt_verdicts)이 이미 있으면 건너뛴다. 실패하면 줄을 남기지 않는다 → 다음에 다시.
//   * 회차마다 확인 답변은 그 회차의 가장 최근 확인 답 줄의 글이다 (없으면 빈 글).
// 예전 확인 답 일치 (11.25 전 응시, 확인 질문 하나에 한 번, judgeFollowupAnswer)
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
import { retry } from "./exam-ai/common";
import { findCopiedSentences, type ClassifyInput, type ClassifyResult } from "./exam-ai/highlight";
import type { BundleRules } from "./exam-ai/judge";
import type { ExamAiPrompt } from "./exam-ai/prompt";
import type { RoundsVerdictInput, RoundsVerdictResult, Verdict, VerdictInput, VerdictResult } from "./exam-ai/verdict";
import type { AttemptStatus, Bundle, ExamLanguage, FollowupKind } from "./db-enums";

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

export type AfterExamRound = {
  round: number;
  answerId: number;
  kind: FollowupKind;
  body: string;
  /** 인용한 답안 문장 (sentences.id). 공통 질문이면 null. */
  quoteSentenceId: number | null;
  /** 그 회차의 가장 최근 확인 답 글. 없으면 빈 글. */
  reply: string;
};

export type AfterExamAttempt = {
  examId: number;
  status: AttemptStatus;
  language: ExamLanguage | null;
  rules: Record<Bundle, BundleRules>;
  /** 시험 순서 (문항 → 소문항). 회차 판정에 소문항을 이 순서로 넘긴다. */
  answers: (AfterExamAnswer & { questionPosition: number; position: number })[];
  /** 확인 질문 회차 (회차 순). 예전 응시면 빈 배열. */
  rounds: AfterExamRound[];
  /** 회차 판정 줄이 이미 있는지 (followup_attempt_verdicts). */
  roundsJudged: boolean;
};

export type AfterExamRepo = {
  /** 응시가 없으면 null. */
  load(attemptId: number): Promise<AfterExamAttempt | null>;
  insertVerdict(row: { questionId: number; verdict: Verdict; reason: string }): Promise<void>;
  /** 응시 하나의 회차 판정 한 줄 (followup_attempt_verdicts). */
  insertAttemptVerdict(row: { attemptId: number; verdict: Verdict; reason: string; mismatchRounds: number[] }): Promise<void>;
  /** 비어 있는 사람의 몫 표시만 적는다 (한 번 적히면 고정). */
  markHumanParts(rows: { sentenceId: number; isHumanPart: boolean }[]): Promise<void>;
  /** 칸의 하이라이트를 한 번에 적는다 (save_answer_highlights). */
  saveHighlights(answerId: number, rubric: { sentenceId: number; rubricItemId: number }[], copies: { sentenceId: number; aiTurnId: number }[]): Promise<void>;
};

export type AfterExamDeps = {
  /** verdict: 예전 확인 질문(칸마다 1개) 판정, verdictRounds: 3회 전체 판정. */
  prompts: { verdict: ExamAiPrompt; verdictRounds: ExamAiPrompt; highlight: ExamAiPrompt };
  judge: (input: VerdictInput, scope: AiCallScope) => Promise<VerdictResult>;
  judgeRounds: (input: RoundsVerdictInput, scope: AiCallScope) => Promise<RoundsVerdictResult>;
  classify: (input: ClassifyInput, scope: AiCallScope) => Promise<ClassifyResult>;
  /** 옮긴 문장 유사도 기준값. 없으면 highlight.ts의 COPY_THRESHOLD. */
  copyThreshold?: number;
};

export type Tally = { done: number; skipped: number; failed: number };

export type AfterExamResult =
  | { ok: false; reason: "not_found" | "not_completed" }
  | { ok: true; verdicts: Tally; highlights: Tally };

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

  // 3회 전체 판정: 답안 문장은 시험 순서로 이어 붙인 번호를 준다 (회차 생성 때와 같은 번호 매기기)
  const judgeRoundsOnce = async () => {
    if (attempt.rounds.length === 0) return;
    if (attempt.roundsJudged) return count(verdicts, "skipped");
    const ordered = [...attempt.answers].sort((x, y) => x.questionPosition - y.questionPosition || x.position - y.position || x.answerId - y.answerId);
    let next = 1;
    const noOf = new Map<number, number>();
    const subNo = new Map<number, number>();
    const subquestions = ordered.map((a, i) => {
      subNo.set(a.answerId, i + 1);
      return {
        no: i + 1,
        questionPosition: a.questionPosition,
        position: a.position,
        passage: a.passage,
        prompt: a.subquestionPrompt,
        sentences: [...a.sentences].sort((x, y) => x.position - y.position).map((x) => {
          const no = next++;
          noOf.set(x.id, no);
          return { no, body: x.body };
        }),
      };
    });
    const rounds = [...attempt.rounds].sort((x, y) => x.round - y.round).map((r) => ({
      round: r.round,
      subquestionNo: subNo.get(r.answerId) ?? 0,
      quoteNo: r.quoteSentenceId === null ? null : (noOf.get(r.quoteSentenceId) ?? -1),
      kind: r.kind,
      question: r.body,
      reply: r.reply,
    }));
    // 인용 문장이 이 응시의 답안 문장에 없으면 판정할 대상이 없다 (잘못된 줄. 다시 돌려도 같으므로 실패로 센다)
    if (rounds.some((r) => r.quoteNo === -1)) return count(verdicts, "failed");
    const result = await retry(() => deps.judgeRounds({ prompt: deps.prompts.verdictRounds, language, subquestions, rounds }, verdictScope));
    if (result.outcome === "failed") return count(verdicts, "failed");
    await repo.insertAttemptVerdict({ attemptId, verdict: result.verdict, reason: result.reason, mismatchRounds: result.mismatchRounds });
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

  await Promise.all([judgeRoundsOnce(), ...attempt.answers.flatMap((a) => [judgeOne(a), highlightOne(a)])]);
  return { ok: true, verdicts, highlights };
}
