"use client";

import type { Bundle } from "@/lib/db-enums";

import { OutlineLink, OutlineNav, useActiveSection } from "../../../outline";
import { profText } from "../../../text";
import { itemAnchor, SETUP_ANCHORS } from "./setup-anchors";
import type { QuestionF } from "./setup-form-model";

/**
 * 문항 설정 목차 (넓은 화면에서 왼쪽에 붙어 있다). 소문항마다 고른 묶음을 글자 하나로 보여서,
 * 긴 화면을 내려 보지 않고도 어디가 비었는지 안다. 누르면 그 칸으로 건너뛴다.
 */
export function SetupOutline({
  questions,
  missingCount,
  readyStep,
  hasTranslations,
}: {
  questions: QuestionF[];
  missingCount: number;
  /** 준비 완료 단계를 보고 있다: [선택 완료] 전에 채울 것은 빼고 문항 번역 칸을 넣는다. */
  readyStep: boolean;
  /** 문항 번역 칸이 화면에 있다 (준비 완료에서 켠 외국어가 있을 때). */
  hasTranslations: boolean;
}) {
  const ids = [
    SETUP_ANCHORS.status,
    SETUP_ANCHORS.languages,
    ...(hasTranslations ? [SETUP_ANCHORS.translations] : []),
    SETUP_ANCHORS.materials,
    SETUP_ANCHORS.basics,
    ...questions.flatMap((q) => [itemAnchor(q.key), ...q.subquestions.map((s) => itemAnchor(s.key))]),
    ...(readyStep ? [] : [SETUP_ANCHORS.missing]),
  ];
  const active = useActiveSection(ids);

  return (
    <OutlineNav>
      <Item id={SETUP_ANCHORS.status} active={active}>{profText.statusTitle}</Item>
      <Item id={SETUP_ANCHORS.languages} active={active}>{profText.examLanguagesTitle}</Item>
      {hasTranslations && <Item id={SETUP_ANCHORS.translations} active={active}>{profText.outlineTranslations}</Item>}
      <Item id={SETUP_ANCHORS.materials} active={active}>{profText.materialsTitle}</Item>
      <Item id={SETUP_ANCHORS.basics} active={active}>{profText.outlineBasics}</Item>
      {questions.map((q, qi) => (
        <li key={q.key} className="mt-2 flex flex-col gap-0.5">
          <OutlineLink id={itemAnchor(q.key)} active={active} strong>
            {profText.question(qi + 1)}
          </OutlineLink>
          <ol className="ml-3 flex flex-col gap-0.5 border-l border-zinc-200 pl-1.5">
            {q.subquestions.map((s, si) => (
              <Item key={s.key} id={itemAnchor(s.key)} active={active}>
                <span className="flex-1">{profText.subquestion(si + 1)}</span>
                <BundleChip bundle={s.bundle} />
              </Item>
            ))}
          </ol>
        </li>
      ))}
      {!readyStep && (
        <li className="mt-2">
          <OutlineLink id={SETUP_ANCHORS.missing} active={active}>
            <span className="flex-1">{profText.missingTitle}</span>
            <span className={`rounded-full px-1.5 text-xs font-semibold tabular-nums ${missingCount === 0 ? "bg-emerald-50 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>
              {missingCount === 0 ? "✓" : missingCount}
            </span>
          </OutlineLink>
        </li>
      )}
    </OutlineNav>
  );
}

function Item({ id, active, children }: { id: string; active: string | null; children: React.ReactNode }) {
  return (
    <li>
      <OutlineLink id={id} active={active}>
        {children}
      </OutlineLink>
    </li>
  );
}

/** 고른 묶음 글자. 아직 안 골랐으면 빈 점선 칸 (선택 완료 전에 채울 것). A는 AI가 꺼지는 묶음이라 진하게. */
function BundleChip({ bundle }: { bundle: Bundle | null }) {
  if (bundle === null) {
    return <span title={profText.bundleNone} className="size-5 rounded border border-dashed border-amber-400" />;
  }
  const tone = bundle === "A" ? "bg-ink text-white" : "bg-brand-50 text-brand-700 ring-1 ring-brand-200";
  return (
    <span title={profText.bundleNames[bundle]} className={`flex size-5 items-center justify-center rounded text-[0.6875rem] font-bold ${tone}`}>
      {bundle}
    </span>
  );
}
