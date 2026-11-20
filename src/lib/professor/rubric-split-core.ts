// S1 [AI로 나누기] (구현순서 C-3, FRD 4절): 교수가 쓴 채점 기준 문장을 AI가 항목으로 나눠 제안한다.
// next/*·server-only에 기대지 않는다. DB는 RubricSplitRepo, AI는 deps로 받는다.
//
// - 시험이 작성 중(draft)일 때만. 채점 기준은 작성 중에만 바꿀 수 있다 (FRD 3절).
// - 넣는 것은 화면이 들고 있는 글(문장·제시문·발문)이다. 아직 저장하지 않은 소문항에서도 누를 수 있어야 해서 DB에서 읽지 않는다.
// - 제안은 DB에 쓰지 않는다. 화면이 폼에 넣고, 교수가 저장해야 기준이 된다 (원문 문장도 저장하지 않는다).
// - 앱의 한계(SETUP_LIMITS)에 맞지 않는 제안은 실패로 돌려준다: 폼에 넣었을 때 저장이 막히는 제안을 내지 않는다.
//   배점만은 예외다. 범위 밖이거나 소수 둘째 자리가 있으면 비운다 (교수가 채운다).
// - 다시 부르지 않는다: Claude 한 번(최대 30초)이 화면의 서버 액션 시간(setup/page.tsx maxDuration)에 맞는다. 실패하면 교수가 다시 누른다.
import type { AiCallScope } from "../ai/claude";
import type { ExamAiPrompt } from "../exam-ai/prompt";
import type { RubricSplitInput, RubricSplitItem, RubricSplitResult as SplitOutput } from "../exam-ai/rubric-split";
import { isPositiveInt } from "../ids";
import { isRubricPoints, SETUP_LIMITS as L, type SetupRepo } from "./setup-core";

export type RubricSuggestion = RubricSplitItem;

export type RubricSplitFailure = "invalid" | "not_found" | "locked" | "failed";
export type RubricSplitResult = { ok: true; items: RubricSuggestion[] } | { ok: false; reason: RubricSplitFailure };

/** 시험이 교수의 로그인 정보로 보이는지와 그 상태 (설정 저장과 같은 확인). */
export type RubricSplitRepo = Pick<SetupRepo, "findExam">;

export type RubricSplitDeps = {
  prompt: ExamAiPrompt;
  split: (input: RubricSplitInput, scope: AiCallScope) => Promise<SplitOutput>;
};

export async function splitRubricCore(
  input: { examId: unknown; sentence: unknown; passage: unknown; prompt: unknown },
  repo: RubricSplitRepo,
  deps: RubricSplitDeps,
): Promise<RubricSplitResult> {
  if (!input || typeof input !== "object") return { ok: false, reason: "invalid" };
  const { examId, sentence, passage, prompt } = input;
  if (!isPositiveInt(examId)) return { ok: false, reason: "invalid" };
  if (typeof sentence !== "string" || sentence.trim() === "" || sentence.length > L.rubricSentence) return { ok: false, reason: "invalid" };
  if (typeof passage !== "string" || passage.length > L.passage) return { ok: false, reason: "invalid" };
  if (typeof prompt !== "string" || prompt.length > L.prompt) return { ok: false, reason: "invalid" };

  const exam = await repo.findExam(examId);
  if (!exam) return { ok: false, reason: "not_found" };
  if (exam.status !== "draft") return { ok: false, reason: "locked" };

  const out = await deps.split(
    { prompt: deps.prompt, sentence, passage, subquestionPrompt: prompt },
    { purpose: "rubric_split", examId, attemptId: null },
  );
  if (out.outcome !== "split") return { ok: false, reason: "failed" };
  const items = fitLimits(out.items);
  return items ? { ok: true, items } : { ok: false, reason: "failed" };
}

/** 앱의 한계에 맞춘다. 항목이 없거나 너무 많거나, 이름·설명이 너무 길면 null. */
export function fitLimits(items: readonly RubricSplitItem[]): RubricSuggestion[] | null {
  if (items.length === 0 || items.length > L.rubricPerSubquestion) return null;
  if (items.some((it) => it.name.length > L.rubricName || it.description.length > L.rubricDescription)) return null;
  return items.map((it) => ({ ...it, points: isRubricPoints(it.points) ? it.points : null }));
}
