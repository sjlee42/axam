"use client";

// 제시문 칸 (setup-form). 제시문은 마크다운을 받는다 (FRD 4절): [코드 넣기], 한 줄 안내, 학생 화면과 같은 미리보기.
import { useEffect, useId, useRef, useState } from "react";

import { PassageMarkdown } from "@/app/passage-markdown";

import { profText } from "../../../text";
import { wrapInCodeFence } from "./code-insert";
import { inputCls, smallBtn } from "./form-classes";

type Props = {
  value: string;
  maxLength: number;
  disabled: boolean;
  onChange: (next: string) => void;
};

export function PassageField({ value, maxLength, disabled, onChange }: Props) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  // [코드 넣기] 뒤 새 글이 칸에 들어간 다음에 커서를 코드 블록 안에 둔다.
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [tooLong, setTooLong] = useState(false);

  useEffect(() => {
    const el = area.current;
    const sel = pendingSelection.current;
    if (!el || !sel) return;
    pendingSelection.current = null;
    el.focus();
    el.setSelectionRange(sel.start, sel.end);
  }, [value]);

  const insertCode = () => {
    const el = area.current;
    if (!el) return;
    const out = wrapInCodeFence(value, el.selectionStart, el.selectionEnd);
    if (out.text.length > maxLength) {
      setTooLong(true);
      return;
    }
    setTooLong(false);
    pendingSelection.current = { start: out.selectionStart, end: out.selectionEnd };
    onChange(out.text);
  };

  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="label">
          {profText.passageLabel}
        </label>
        <div className="flex gap-1">
          {!disabled && (
            <button type="button" className={smallBtn} onClick={insertCode}>
              {profText.passageCodeButton}
            </button>
          )}
          <button type="button" className={smallBtn} aria-expanded={previewOpen} onClick={() => setPreviewOpen((open) => !open)}>
            {previewOpen ? profText.passagePreviewHide : profText.passagePreviewShow}
          </button>
        </div>
      </div>
      <textarea
        id={id}
        ref={area}
        rows={5}
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        placeholder={profText.passagePlaceholder}
        onChange={(e) => {
          setTooLong(false);
          onChange(e.target.value);
        }}
        className={`${inputCls()} font-[inherit]`}
      />
      <p className="hint">{profText.passageMarkdownHint}</p>
      {tooLong && (
        <p role="alert" className="text-red-700">
          {profText.passageCodeTooLong}
        </p>
      )}
      {previewOpen && (
        <section aria-label={profText.passagePreviewTitle} className="mt-1 rounded-md border border-dashed border-zinc-300 bg-white p-4">
          <h3 className="mb-2 text-sm text-zinc-500">{profText.passagePreviewTitle}</h3>
          {value.trim() ? <PassageMarkdown text={value} className="text-base leading-7" /> : <p className="text-zinc-400">{profText.passagePreviewEmpty}</p>}
        </section>
      )}
    </div>
  );
}
