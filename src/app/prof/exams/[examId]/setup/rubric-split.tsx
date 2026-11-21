"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import type { RubricSuggestion } from "@/lib/professor/rubric-split-core";
import { SETUP_LIMITS as L } from "@/lib/professor/setup-core";

import { splitRubricAction } from "../../../actions";
import { profText } from "../../../text";
import { inputCls, smallBtn } from "./form-classes";
import { isBlankRubric, suggestionRow, type SubF } from "./setup-form-model";

/**
 * [AI로 나누기] (FRD 4절): 교수가 쓴 채점 기준 문장을 AI가 항목으로 나눠 폼에 넣는다. 저장 전에는 기준이 아니다.
 * 넣는 것은 지금 폼의 글(문장·제시문·발문)이다. 지금 항목이 있으면 [바꿔 넣기 / 뒤에 덧붙이기]를 고르게 한다.
 * 실패하면 알림만 보이고 폼은 그대로다. 문장은 저장하지 않는다.
 */
export function RubricSplit({ examId, passage, sub, edit }: { examId: number; passage: string; sub: SubF; edit: (fn: (draft: SubF) => void) => void }) {
  const [sentence, setSentence] = useState("");
  const [offer, setOffer] = useState<RubricSuggestion[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // 결과가 왔을 때의 항목으로 묻는다 (기다리는 동안 교수가 항목을 고칠 수 있다)
  const rubricNow = useRef(sub.rubric);
  useEffect(() => {
    rubricNow.current = sub.rubric;
  }, [sub.rubric]);

  const kept = sub.rubric.filter((r) => !isBlankRubric(r));
  const put = (items: RubricSuggestion[], mode: "replace" | "append") => {
    edit((d) => void (d.rubric = [...(mode === "append" ? d.rubric.filter((r) => !isBlankRubric(r)) : []), ...items.map(suggestionRow)]));
    setOffer(null);
  };

  const run = () => {
    if (pending || sentence.trim() === "") return;
    setOffer(null);
    setMessage(null);
    startTransition(async () => {
      const r = await splitRubricAction({ examId, sentence, passage, prompt: sub.prompt }).catch(() => ({ ok: false, reason: "error" }) as const);
      if (!r.ok) {
        setMessage(r.reason === "locked" || r.reason === "not_logged_in" ? profText.rubricSplitErrors[r.reason] : profText.rubricSplitErrors.failed);
        return;
      }
      if (rubricNow.current.every(isBlankRubric)) put(r.items, "replace");
      else setOffer(r.items);
    });
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed border-zinc-300 bg-white p-3 text-sm">
      <label className="flex flex-col gap-1">
        <span className="label">{profText.rubricSplitLabel}</span>
        <textarea rows={3} value={sentence} maxLength={L.rubricSentence} onChange={(e) => setSentence(e.target.value)} className={inputCls()} />
      </label>
      <p className="text-xs text-zinc-500">{profText.rubricSplitNote}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={smallBtn} disabled={pending || sentence.trim() === ""} onClick={run}>
          {pending ? profText.rubricSplitting : profText.rubricSplitButton}
        </button>
        {message && (
          <span role="status" className="text-red-700">
            {message}
          </span>
        )}
      </div>
      {offer && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-md bg-sky-50 px-3 py-2 text-sky-900">
          <span>{profText.rubricSplitChoose(offer.length)}</span>
          <button type="button" className={smallBtn} onClick={() => put(offer, "replace")}>
            {profText.rubricSplitReplace}
          </button>
          <button type="button" className={smallBtn} disabled={kept.length + offer.length > L.rubricPerSubquestion} onClick={() => put(offer, "append")}>
            {profText.rubricSplitAppend}
          </button>
          <button type="button" className={smallBtn} onClick={() => setOffer(null)}>
            {profText.rubricSplitCancel}
          </button>
        </div>
      )}
    </div>
  );
}
