"use client";

import { useEffect, useMemo, useState, useTransition } from "react";

import { missingForSelection, parseSetupDoc, SETUP_LIMITS as L, type Rulebook, type SetupDoc } from "@/lib/professor/setup-core";
import type { ExamStatus } from "@/lib/db-enums";

import { saveExamSetupAction, type SetupActionResult } from "../../../actions";
import { profText } from "../../../text";
import { addBtn, inputCls, removeBtn, smallBtn } from "./form-classes";
import { MissingBox } from "./missing-box";
import { PassageField } from "./passage-field";
import { itemAnchor, SETUP_ANCHORS } from "./setup-anchors";
import { emptyQuestion, emptySub, fromForm, intOk, move, toForm, type DocF } from "./setup-form-model";
import { SetupOutline } from "./setup-outline";
import { StatusPanel } from "./status-panel";
import { Subquestion } from "./subquestion";
import { useSetupSession } from "./use-setup-session";

export function SetupForm({
  examId,
  status,
  initial,
  rules,
  unfinishedAttempts,
  readyStep,
  hasTranslations,
  children,
}: {
  examId: number;
  status: ExamStatus;
  initial: SetupDoc;
  rules: Rulebook;
  unfinishedAttempts: number;
  /** 단계 줄에서 준비 완료를 보고 있다 (목차가 그 단계의 일을 먼저 보인다). */
  readyStep: boolean;
  /** 문항 번역 칸이 children에 있다. */
  hasTranslations: boolean;
  children?: React.ReactNode;
}) {
  const [form, setForm] = useState<DocF>(() => toForm(initial));
  const [saved, setSaved] = useState<SetupDoc>(initial);
  const [result, setResult] = useState<SetupActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const canEditAll = status === "draft";
  const canEditBundle = status === "draft" || status === "checking";
  const editable = canEditAll || canEditBundle;

  const doc = useMemo(() => fromForm(form), [form]);
  const valid = useMemo(() => parseSetupDoc(doc) !== null, [doc]);
  const missing = useMemo(() => missingForSelection(doc, rules), [doc, rules]);
  const dirty = JSON.stringify(doc) !== JSON.stringify(saved);
  const setupSessionId = useSetupSession(examId, status === "draft");

  // 저장하지 않고 화면을 떠나려 하면 브라우저가 한 번 묻는다.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = (fn: (draft: DocF) => void) => {
    setResult(null);
    setForm((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
  };

  const save = () => {
    if (!valid || pending) return;
    startTransition(async () => {
      const r = await saveExamSetupAction({ examId, doc });
      setResult(r);
      if (r.ok) {
        setSaved(r.doc);
        setForm(toForm(r.doc));
      }
    });
  };

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
      <SetupOutline questions={form.questions} missingCount={missing.length} readyStep={readyStep} hasTranslations={hasTranslations} />
      <form
        className="flex min-w-0 flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <StatusPanel examId={examId} status={status} unfinishedAttempts={unfinishedAttempts} dirty={dirty} setupSessionId={setupSessionId} />
        {status === "checking" && <p className="notice notice-warn">{profText.lockedChecking}</p>}
        {!editable && <p className="notice notice-info">{profText.lockedReady(profText.examStatus[status])}</p>}

        {children}

        <section id={SETUP_ANCHORS.basics} className="flex flex-wrap items-end gap-4 card">
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
            <span className="label">{profText.examTitleLabel}</span>
            <input
              value={form.title}
              maxLength={L.title}
              disabled={!canEditAll}
              onChange={(e) => edit((d) => void (d.title = e.target.value))}
              className={inputCls(form.title.trim() !== "")}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{profText.durationLabel}</span>
            <input
              type="number"
              min={L.durationMinutes.min}
              max={L.durationMinutes.max}
              step={1}
              value={form.durationMinutes}
              disabled={!canEditAll}
              onChange={(e) => edit((d) => void (d.durationMinutes = e.target.value))}
              className={`${inputCls(intOk(form.durationMinutes, L.durationMinutes.min, L.durationMinutes.max))} w-28`}
            />
          </label>
        </section>

        {form.questions.map((q, qi) => (
          <section key={q.key} id={itemAnchor(q.key)} className="flex flex-col gap-4 card">
            <div className="flex items-center justify-between gap-2">
              <h2>{profText.question(qi + 1)}</h2>
              {canEditAll && (
                <div className="flex gap-1">
                  <button type="button" className={smallBtn} disabled={qi === 0} onClick={() => edit((d) => void (d.questions = move(d.questions, qi, -1)))}>
                    {profText.moveUp}
                  </button>
                  <button
                    type="button"
                    className={smallBtn}
                    disabled={qi === form.questions.length - 1}
                    onClick={() => edit((d) => void (d.questions = move(d.questions, qi, 1)))}
                  >
                    {profText.moveDown}
                  </button>
                  <button type="button" className={removeBtn} onClick={() => edit((d) => void d.questions.splice(qi, 1))}>
                    {profText.remove}
                  </button>
                </div>
              )}
            </div>
            <PassageField
              value={q.passage}
              maxLength={L.passage}
              disabled={!canEditAll}
              onChange={(next) => edit((d) => void (d.questions[qi].passage = next))}
            />

            {q.subquestions.map((s, si) => (
              <Subquestion
                key={s.key}
                anchorId={itemAnchor(s.key)}
                examId={examId}
                passage={q.passage}
                label={`${profText.subquestion(si + 1)}`}
                sub={s}
                rules={rules}
                canEditAll={canEditAll}
                canEditBundle={canEditBundle}
                isFirst={si === 0}
                isLast={si === q.subquestions.length - 1}
                edit={(fn) => edit((d) => fn(d.questions[qi].subquestions[si]))}
                onMove={(by) => edit((d) => void (d.questions[qi].subquestions = move(d.questions[qi].subquestions, si, by)))}
                onRemove={() => edit((d) => void d.questions[qi].subquestions.splice(si, 1))}
              />
            ))}
            {canEditAll && q.subquestions.length < L.subquestionsPerQuestion && (
              <button type="button" className={addBtn} onClick={() => edit((d) => void d.questions[qi].subquestions.push(emptySub()))}>
                {profText.addSubquestion}
              </button>
            )}
          </section>
        ))}
        {canEditAll && form.questions.length < L.questions && (
          <button type="button" className={addBtn} onClick={() => edit((d) => void d.questions.push(emptyQuestion()))}>
            {profText.addQuestion}
          </button>
        )}

        <MissingBox missing={missing} />

        {editable && (
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-4 rounded-t-xl border border-b-0 border-zinc-200 bg-white/95 px-5 py-3 shadow-raised backdrop-blur">
            <button
              type="submit"
              disabled={!valid || pending || !dirty}
              className="btn btn-primary"
            >
              {pending ? profText.saving : profText.saveSetup}
            </button>
            <p role="status" className="text-sm">
              {!valid ? (
                <span className="text-red-700">{profText.fieldInvalid}</span>
              ) : result && !result.ok ? (
                <span className="text-red-700">{profText.setupErrors[result.reason]}</span>
              ) : dirty ? (
                <span className="text-amber-700">{profText.unsavedSetup}</span>
              ) : result?.ok ? (
                <span className="text-emerald-700">{profText.savedSetup}</span>
              ) : null}
            </p>
          </div>
        )}
      </form>
    </div>
  );
}
