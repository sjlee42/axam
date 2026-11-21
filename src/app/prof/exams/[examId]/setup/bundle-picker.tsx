import { BUNDLES, type Rulebook } from "@/lib/professor/setup-core";
import type { Bundle } from "@/lib/db-enums";

import { profText } from "../../../text";

/** 소문항마다 묶음 고르기 (FRD 4절). 고른 묶음의 허용·금지를 규칙표 그대로 보여 준다. AI가 추천하지 않는다. */
export function BundlePicker({ bundle, rules, disabled, onChange }: { bundle: Bundle | null; rules: Rulebook; disabled: boolean; onChange: (b: Bundle) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="label mb-1">{profText.bundleLabel}</legend>
      <div className="flex flex-wrap gap-2">
        {BUNDLES.map((b) => (
          <label
            key={b}
            className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-600/30 ${
              bundle === b ? "border-brand-600 bg-brand-600 text-white" : "border-zinc-300 bg-white hover:bg-zinc-50"
            } ${disabled ? "cursor-default opacity-60" : ""}`}
          >
            <input type="radio" className="sr-only" checked={bundle === b} disabled={disabled} onChange={() => onChange(b)} />
            {profText.bundleNames[b]}
          </label>
        ))}
        {bundle === null && <span className="self-center text-sm text-zinc-500">{profText.bundleNone}</span>}
      </div>
      {bundle && (
        <div className="grid gap-3 rounded-md border border-zinc-200 bg-white p-3 text-sm sm:grid-cols-2">
          <RuleList title={profText.allowedLabel} items={rules[bundle].allowed} />
          <RuleList title={profText.forbiddenLabel} items={rules[bundle].forbidden} />
          {bundle === "A" && <p className="text-xs text-zinc-500 sm:col-span-2">{profText.aiOff}</p>}
        </div>
      )}
      <TypeGuide />
    </fieldset>
  );
}

function RuleList({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="mb-1 font-medium text-zinc-600">{title}</p>
      {items.length === 0 ? (
        <p className="text-zinc-500">{profText.nothing}</p>
      ) : (
        <ul className="list-disc pl-5">
          {items.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 기획의도 부록 "문제 유형 10가지". 고를 때 보는 안내이고, AI가 유형을 판별하지 않는다.
const TYPES: [string, string, Bundle][] = [
  ["용어 확인", "정해진 답을 기억해 씀", "A"],
  ["개념 설명", "개념·원리를 자기 말로 설명", "A"],
  ["풀이 서술", "계산 과정과 이유를 함께 씀", "B"],
  ["자료 해석", "그래프·통계를 읽고 해석", "B"],
  ["사례 분석", "현실 상황을 이론으로 분석", "B"],
  ["비교·대조", "두 이론·입장의 같고 다른 점", "B"],
  ["조건 변화", "가정을 바꾸면 결과가 어떻게 되나", "B"],
  ["비판형", "주어진 글·답의 오류를 찾아 반박", "C"],
  ["찬반 논증", "입장을 정하고 근거로 논증", "D"],
  ["제안·설계", "정책·해결책을 직접 만들어 냄", "D"],
];

function TypeGuide() {
  return (
    <details className="text-sm">
      <summary className="link cursor-pointer">{profText.typeGuide}</summary>
      <table className="mt-2 w-full border-collapse text-left">
        <tbody>
          {TYPES.map(([name, what, b]) => (
            <tr key={name} className="border-t border-zinc-200">
              <td className="py-1 pr-3 font-medium">{name}</td>
              <td className="py-1 pr-3 text-zinc-600">{what}</td>
              <td className="py-1">{profText.bundleNames[b]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
