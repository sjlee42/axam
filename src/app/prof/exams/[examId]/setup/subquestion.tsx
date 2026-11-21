"use client";

import { FOLLOWUP_KINDS, SETUP_LIMITS as L, type Rulebook } from "@/lib/professor/setup-core";
import type { FollowupKind } from "@/lib/db-enums";

import { profText } from "../../../text";
import { BundlePicker } from "./bundle-picker";
import { addBtn, inputCls, removeBtn, smallBtn } from "./form-classes";
import { RubricSplit } from "./rubric-split";
import { emptyFollowup, emptyRubric, intOk, pointsOk, pointsTotal, type SubF } from "./setup-form-model";

/** 소문항 하나: 질문·분량·질문 횟수·묶음·채점 기준·공통 확인 질문. */
export function Subquestion({
  anchorId,
  examId,
  passage,
  label,
  sub: s,
  rules,
  canEditAll,
  canEditBundle,
  isFirst,
  isLast,
  edit,
  onMove,
  onRemove,
}: {
  anchorId: string;
  examId: number;
  passage: string;
  label: string;
  sub: SubF;
  rules: Rulebook;
  canEditAll: boolean;
  canEditBundle: boolean;
  isFirst: boolean;
  isLast: boolean;
  edit: (fn: (draft: SubF) => void) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const total = pointsTotal(s.rubric);
  const allowedKinds = s.bundle ? rules[s.bundle].followup_kinds : FOLLOWUP_KINDS;

  return (
    <div id={anchorId} className="card-inset flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h3>{label}</h3>
        {canEditAll && (
          <div className="flex gap-1">
            <button type="button" className={smallBtn} disabled={isFirst} onClick={() => onMove(-1)}>
              {profText.moveUp}
            </button>
            <button type="button" className={smallBtn} disabled={isLast} onClick={() => onMove(1)}>
              {profText.moveDown}
            </button>
            <button type="button" className={removeBtn} onClick={onRemove}>
              {profText.remove}
            </button>
          </div>
        )}
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="label">{profText.promptLabel}</span>
        <textarea rows={3} value={s.prompt} maxLength={L.prompt} disabled={!canEditAll} onChange={(e) => edit((d) => void (d.prompt = e.target.value))} className={inputCls()} />
      </label>

      <div className="flex flex-wrap gap-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="label">{profText.charLimitLabel}</span>
          <input
            type="number"
            min={L.charLimit.min}
            max={L.charLimit.max}
            step={1}
            value={s.charLimit}
            disabled={!canEditAll}
            onChange={(e) => edit((d) => void (d.charLimit = e.target.value))}
            className={`${inputCls(intOk(s.charLimit, L.charLimit.min, L.charLimit.max))} w-28`}
          />
        </label>
        {s.bundle !== "A" && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="label">{profText.aiLimitLabel}</span>
            <input
              type="number"
              min={L.aiQuestionLimit.min}
              max={L.aiQuestionLimit.max}
              step={1}
              value={s.aiQuestionLimit}
              disabled={!canEditAll}
              onChange={(e) => edit((d) => void (d.aiQuestionLimit = e.target.value))}
              className={`${inputCls(intOk(s.aiQuestionLimit, L.aiQuestionLimit.min, L.aiQuestionLimit.max))} w-28`}
            />
          </label>
        )}
      </div>

      <BundlePicker bundle={s.bundle} rules={rules} disabled={!canEditBundle} onChange={(b) => edit((d) => void (d.bundle = b))} />

      <fieldset className="flex flex-col gap-2">
        <legend className="label mb-1 flex w-full items-baseline justify-between">
          <span>{profText.rubricLabel}</span>
          <span className="font-normal text-zinc-500">{profText.rubricTotal(Math.round(total * 10) / 10)}</span>
        </legend>
        {canEditAll && <RubricSplit examId={examId} passage={passage} sub={s} edit={edit} />}
        {s.rubric.map((r, ri) => (
          <div
            key={r.key}
            className={`relative grid grid-cols-[1fr_6rem_auto] gap-2 rounded-md border bg-white p-3 sm:grid-cols-[12rem_1fr_6rem_auto] ${
              r.aiSuggested ? "border-sky-300" : "border-zinc-200"
            }`}
          >
            {r.aiSuggested && (
              <span className="absolute -top-2 left-2 rounded bg-sky-100 px-1.5 text-[11px] leading-4 text-sky-800">{profText.rubricAiBadge}</span>
            )}
            <input
              aria-label={`${profText.rubricName} ${ri + 1}`}
              placeholder={profText.rubricName}
              value={r.name}
              maxLength={L.rubricName}
              disabled={!canEditAll}
              onChange={(e) => edit((d) => void (d.rubric[ri].name = e.target.value))}
              className={`${inputCls()} col-span-3 text-sm sm:col-span-1`}
            />
            <textarea
              aria-label={`${profText.rubricDescription} ${ri + 1}`}
              placeholder={profText.rubricDescription}
              rows={1}
              value={r.description}
              maxLength={L.rubricDescription}
              disabled={!canEditAll}
              onChange={(e) => edit((d) => void (d.rubric[ri].description = e.target.value))}
              className={`${inputCls()} text-sm`}
            />
            <input
              aria-label={`${profText.rubricPoints} ${ri + 1}`}
              placeholder={profText.rubricPoints}
              type="number"
              inputMode="decimal"
              min={L.rubricPoints.min}
              max={L.rubricPoints.max}
              step={0.1}
              value={r.points}
              disabled={!canEditAll}
              onChange={(e) => edit((d) => void (d.rubric[ri].points = e.target.value))}
              className={`${inputCls(pointsOk(r.points))} text-sm`}
            />
            {canEditAll && (
              <button type="button" className={removeBtn} onClick={() => edit((d) => void d.rubric.splice(ri, 1))}>
                {profText.remove}
              </button>
            )}
          </div>
        ))}
        {canEditAll && s.rubric.length < L.rubricPerSubquestion && (
          <button type="button" className={addBtn} onClick={() => edit((d) => void d.rubric.push(emptyRubric()))}>
            {profText.addRubric}
          </button>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="label mb-1">{profText.followupLabel}</legend>
        <p className="text-xs text-zinc-500">{profText.followupNote}</p>
        {s.commonFollowups.map((f, fi) => {
          const kindOk = allowedKinds.includes(f.kind);
          return (
            <div key={f.key} className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-white p-3 sm:flex-row sm:items-start">
              <select
                aria-label={`${profText.followupLabel} ${fi + 1}`}
                value={f.kind}
                disabled={!canEditAll}
                onChange={(e) => edit((d) => void (d.commonFollowups[fi].kind = e.target.value as FollowupKind))}
                className={`${inputCls(kindOk)} text-sm sm:w-56`}
              >
                {FOLLOWUP_KINDS.map((k) => (
                  <option key={k} value={k} disabled={!allowedKinds.includes(k)}>
                    {profText.followupKinds[k]}
                  </option>
                ))}
              </select>
              <textarea
                rows={2}
                value={f.body}
                maxLength={L.followupBody}
                disabled={!canEditAll}
                onChange={(e) => edit((d) => void (d.commonFollowups[fi].body = e.target.value))}
                className={`${inputCls()} flex-1 text-sm`}
              />
              {canEditAll && (
                <button type="button" className={removeBtn} onClick={() => edit((d) => void d.commonFollowups.splice(fi, 1))}>
                  {profText.remove}
                </button>
              )}
              {!kindOk && <p className="text-xs text-red-700">{profText.followupKindNotAllowed}</p>}
            </div>
          );
        })}
        {canEditAll && s.commonFollowups.length < L.followupsPerSubquestion && (
          <button
            type="button"
            className={addBtn}
            onClick={() => edit((d) => void d.commonFollowups.push(emptyFollowup(allowedKinds[0] ?? "reason")))}
          >
            {profText.addFollowup}
          </button>
        )}
      </fieldset>
    </div>
  );
}
