"use client";

/** 언어 하나의 켜기·끄기 (role=switch). 옆에 설명 한 줄(state). 응시 언어(exam-languages)와 문항 번역(content-translations)이 같이 쓴다. */
export function LanguageSwitch({
  name,
  state,
  on,
  disabled = false,
  onChange,
}: {
  name: string;
  state?: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={`flex w-fit items-center gap-3 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-brand-600/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${on ? "bg-brand-600" : "bg-zinc-300"}`}
      >
        <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : "translate-x-0.5"}`} />
      </button>
      <span className="font-medium text-zinc-800">{name}</span>
      {state && <span className="text-zinc-500">{state}</span>}
    </label>
  );
}
