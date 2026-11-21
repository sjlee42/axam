// S2 확인 질문 샘플 검토 (FRD 5절 "확인 질문 샘플 검토", 8절 "확인 질문 생성 실패"). next/*·server-only에 기대지 않는다.
// DB는 SamplesRepo, AI는 deps로 받는다. 읽기는 read.ts, 쓰기는 write/followup-samples.ts.
//
// [샘플 만들기] (소문항마다 버튼 한 번에 한 묶음)
//   ① 마지막 점검 회차의 정보 모음(허용 질문만으로 받을 수 있는 답)으로 예시 답안을 최대 3개 만든다 (Claude 한 번, purpose leak_check).
//   ② 예시 답안마다 학생 답안처럼 문장으로 나눠 확인 질문 생성 함수(exam-ai/followup.ts)를 그대로 부른다 (동시에, purpose followup_question).
//   ③ 나온 질문을 followup_samples에 넣는다 (공통 질문 표시 없이). 예시 답안과 인용한 문장은 저장하지 않고 이번 응답으로 화면에만 보인다.
//      인용은 문장 번호로 따로 오므로 질문 글(body)에는 들어가지 않는다.
//   - 점검 중(checking)에만, 마지막 회차가 있을 때만. 마지막 점검 뒤 묶음·문구가 바뀌었으면 받지 않는다 (그 정보 모음은 지금 문항의 것이 아니다).
//   - 다시 부르지 않는다: 실패하면 교수가 다시 누른다.
//
// [공통 질문으로 고르기/빼기]
//   - is_common만 바꾼다. 고른 샘플은 S1 설정의 공통 확인 질문에 그대로 나오고(setup-core commonFollowups),
//     [최종 완료] 때 번역되며(translation-core), 확인 질문 생성이 실패하면 학생에게 나간다(student/followup-core).
//   - 작성 중·점검 중에만 (DB 잠금과 같다). 소문항마다 공통 질문은 S1 한도(SETUP_LIMITS.followupsPerSubquestion)까지.
import type { AiCallScope } from "../ai/claude";
import type { ExampleAnswerInput, ExampleAnswerResult } from "../exam-ai/example-answer";
import type { FollowupInput, FollowupKind, FollowupResult } from "../exam-ai/followup";
import type { BundleRules } from "../exam-ai/judge";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import { isPositiveInt } from "../ids";
import { splitSentences } from "../sentences";
import type { Database } from "../supabase/database.types";
import { buildLeakCheckView, type LeakSubSource } from "./leak-check-core";
import { SETUP_LIMITS as L } from "./setup-core";

type Bundle = Database["public"]["Enums"]["bundle"];
type ExamStatus = Database["public"]["Enums"]["exam_status"];

export type FollowupSampleRow = { id: number; subquestionId: number; kind: FollowupKind; body: string; isCommon: boolean };

export type SampleSubContext = {
  examId: number;
  examStatus: ExamStatus;
  /** 점검 회차까지 (누수 점검 화면과 같은 읽기). */
  sub: LeakSubSource;
  passage: string;
  charLimit: number;
  rules: Record<Bundle, BundleRules>;
};

export type SamplesRepo = {
  /** 교수의 로그인 정보로 보이는 소문항. 안 보이면 null. */
  findSub(subquestionId: number): Promise<SampleSubContext | null>;
  /** 샘플 한 줄 넣기 (공통 질문 표시 없이). 시험 내용이 잠겼으면 "locked". */
  insertSample(subquestionId: number, row: { kind: FollowupKind; body: string }): Promise<number | "locked">;
};

export type SamplesDeps = {
  examplePrompt: ExamAiPrompt;
  followupPrompt: ExamAiPrompt;
  makeExamples: (input: ExampleAnswerInput, scope: AiCallScope) => Promise<ExampleAnswerResult>;
  generate: (input: FollowupInput, scope: AiCallScope) => Promise<FollowupResult>;
};

export type MadeExample = {
  /** 예시 답안을 나눈 문장. */
  sentences: string[];
  question:
    | { outcome: "saved"; sampleId: number; kind: FollowupKind; body: string; /** 인용한 문장 (sentences의 번호, 0부터). */ quoteIndex: number }
    | { outcome: "no_quote" | "failed" };
};

export type MakeSamplesFailure = "invalid" | "not_found" | "conflict" | "stale" | "failed";
export type MakeSamplesResult = { ok: true; examples: MadeExample[] } | { ok: false; reason: MakeSamplesFailure };

export async function makeFollowupSamplesCore(input: { subquestionId: unknown }, repo: SamplesRepo, deps: SamplesDeps): Promise<MakeSamplesResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.subquestionId)) return { ok: false, reason: "invalid" };
  const subquestionId = input.subquestionId;
  const found = await repo.findSub(subquestionId);
  if (!found) return { ok: false, reason: "not_found" };
  const [view] = buildLeakCheckView([found.sub]);
  const bundle = view.bundle;
  if (found.examStatus !== "checking" || !view.latest || bundle === null || bundle === "A") return { ok: false, reason: "conflict" };
  if (view.changedSinceLatest.length > 0) return { ok: false, reason: "stale" };

  // ①
  const made = await deps.makeExamples(
    { prompt: deps.examplePrompt, passage: found.passage, subquestionPrompt: view.prompt, charLimit: found.charLimit, collected: view.latest.collected },
    { purpose: "leak_check", examId: found.examId, attemptId: null },
  );
  if (made.outcome !== "made") return { ok: false, reason: "failed" };

  // ②
  const rule = found.rules[bundle];
  const scope: AiCallScope = { purpose: "followup_question", examId: found.examId, attemptId: null };
  const answers = made.answers.map(splitSentences).filter((s) => s.length > 0);
  const results = await Promise.all(
    answers.map((sentences) =>
      deps.generate(
        {
          prompt: deps.followupPrompt,
          bundle,
          kinds: rule?.followup_kinds ?? ["reason"],
          humanPart: rule?.forbidden ?? [],
          passage: found.passage,
          subquestionPrompt: view.prompt,
          language: "ko",
          sentences: sentences.map((body, i) => ({ position: i + 1, body })),
          aiReplies: view.latest!.collected.map((c) => c.reply),
        },
        scope,
      ),
    ),
  );

  // ③ 차례로 넣는다 (화면에 보일 순서 = 번호 순서)
  const examples: MadeExample[] = [];
  for (const [i, r] of results.entries()) {
    const sentences = answers[i];
    if (r.outcome !== "generated" || r.question.length > L.followupBody) {
      examples.push({ sentences, question: { outcome: r.outcome === "no_quote" ? "no_quote" : "failed" } });
      continue;
    }
    const id = await repo.insertSample(subquestionId, { kind: r.kind, body: r.question });
    if (id === "locked") return { ok: false, reason: "conflict" };
    examples.push({ sentences, question: { outcome: "saved", sampleId: id, kind: r.kind, body: r.question, quoteIndex: r.quotePosition - 1 } });
  }
  return { ok: true, examples };
}

// ── 공통 질문으로 고르기/빼기 ──

export type CommonFailure = "invalid" | "not_found" | "conflict" | "too_many";
export type CommonResult = { ok: true } | { ok: false; reason: CommonFailure };

export type CommonRepo = {
  /** 교수의 로그인 정보로 보이는 샘플과 그 시험 상태, 그 소문항에 이미 고른 공통 질문 수. 안 보이면 null. */
  findSample(sampleId: number): Promise<{ examStatus: ExamStatus; isCommon: boolean; commonCount: number } | null>;
  /** 시험 내용이 잠겼으면 "locked". */
  setCommon(sampleId: number, isCommon: boolean): Promise<"ok" | "locked">;
};

export async function setFollowupCommonCore(input: { sampleId: unknown; isCommon: unknown }, repo: CommonRepo): Promise<CommonResult> {
  if (!input || typeof input !== "object" || !isPositiveInt(input.sampleId) || typeof input.isCommon !== "boolean") return { ok: false, reason: "invalid" };
  const found = await repo.findSample(input.sampleId);
  if (!found) return { ok: false, reason: "not_found" };
  if (found.examStatus !== "draft" && found.examStatus !== "checking") return { ok: false, reason: "conflict" };
  if (found.isCommon === input.isCommon) return { ok: true };
  if (input.isCommon && found.commonCount >= L.followupsPerSubquestion) return { ok: false, reason: "too_many" };
  return (await repo.setCommon(input.sampleId, input.isCommon)) === "ok" ? { ok: true } : { ok: false, reason: "conflict" };
}
