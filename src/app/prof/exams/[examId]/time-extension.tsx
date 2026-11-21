"use client";

import { useEffect, useRef, useState } from "react";

import { EXTENSION_REASON_MAX } from "@/lib/professor/extension-core";

import { addTimeExtensionsAction } from "../../actions";
import { MessageLine } from "../../message-line";
import { profText } from "../../text";
import { reasonText, useAction } from "../../use-action";

/**
 * 시간 연장 (extension-core). 학생 목록 행의 체크 칸은 form 속성으로 이 폼에 붙는다 (목록은 서버가 그린다).
 * 받을 수 있는지는 서버가 다시 본다: 시험 상태, 제출 여부, 연장 합이 음수가 되는지.
 */
export function TimeExtension({ examId, formId }: { examId: number; formId: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [selected, setSelected] = useState(0);
  const { pending, message, setMessage, run } = useAction();

  const boxes = () => attemptBoxes(formRef.current);
  const recount = () => setSelected(boxes().filter((b) => b.checked).length);

  // 체크 칸은 폼 밖(표 안)에 있어 change가 폼으로 올라오지 않는다. 문서에서 받아 이 폼의 칸만 센다.
  useEffect(() => {
    const onChange = (e: Event) => {
      const form = formRef.current;
      if (e.target instanceof HTMLInputElement && form && e.target.form === form) setSelected(attemptBoxes(form).filter((b) => b.checked).length);
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, []);

  const selectAll = () => {
    for (const b of boxes()) b.checked = true;
    recount();
  };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const attemptIds = form.getAll("attemptId").map(Number);
    const minutesText = String(form.get("minutes") ?? "").trim();
    const minutes = minutesText === "" ? Number.NaN : Number(minutesText);
    const reason = String(form.get("reason") ?? "").trim();
    if (attemptIds.length === 0 || !Number.isInteger(minutes) || minutes === 0 || reason === "") {
      setMessage({ ok: false, text: profText.extensionErrors.invalid });
      return;
    }
    if (!window.confirm(profText.extensionConfirm(attemptIds.length, minutes, reason))) return;
    run(() => addTimeExtensionsAction({ examId, attemptIds, minutes, reason }), {
      ok: (r) => {
        for (const b of boxes()) b.checked = false;
        recount();
        return profText.extensionDone(r.count, minutes);
      },
      fail: (r) =>
        r.reason === "submitted" || r.reason === "negative_total"
          ? (r.reason === "submitted" ? profText.extensionSubmitted : profText.extensionNegative)(r.pseudonyms)
          : reasonText(profText.extensionErrors, r.reason),
    });
  };

  return (
    <section className="flex flex-col gap-3 card text-sm">
      <h2>{profText.extensionTitle}</h2>
      <p className="text-zinc-600">{profText.extensionNote}</p>
      <p className="text-xs text-zinc-500">{profText.extensionScreenNote}</p>
      <form id={formId} ref={formRef} onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="label">{profText.extensionMinutesLabel}</span>
          <input name="minutes" type="number" step={1} required className="input w-28" />
        </label>
        <label className="flex min-w-64 flex-1 flex-col gap-1">
          <span className="label">{profText.extensionReasonLabel}</span>
          <input name="reason" type="text" required maxLength={EXTENSION_REASON_MAX} placeholder={profText.extensionReasonPlaceholder} className="input" />
        </label>
        <button type="submit" disabled={pending || selected === 0} className="btn btn-primary">
          {profText.extensionButton}
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-3 text-zinc-600">
        <span>{profText.extensionSelected(selected)}</span>
        <button type="button" onClick={selectAll} className="link">
          {profText.extensionSelectAll}
        </button>
      </div>
      <MessageLine message={message} className="whitespace-pre-line" />
    </section>
  );
}

/** 이 폼에 붙은 응시 체크 칸 (표 안에 있어도 form 속성으로 붙은 것까지). */
function attemptBoxes(form: HTMLFormElement | null): HTMLInputElement[] {
  return Array.from(form?.elements ?? []).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && el.name === "attemptId");
}
