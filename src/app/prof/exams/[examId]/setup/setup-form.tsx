"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";

import {
  BUNDLES,
  FOLLOWUP_KINDS,
  missingForSelection,
  parseSetupDoc,
  SETUP_LIMITS as L,
  SUBQUESTION_DEFAULTS,
  type Bundle,
  type FollowupKind,
  type Missing,
  type Rulebook,
  type SetupDoc,
} from "@/lib/professor/setup-core";
import type { RubricSuggestion } from "@/lib/professor/rubric-split-core";
import type { Database } from "@/lib/supabase/database.types";

import { saveExamSetupAction, splitRubricAction, startSetupSessionAction, type SetupActionResult } from "../../../actions";
import { profText } from "../../../text";
import { StatusPanel } from "./status-panel";

type ExamStatus = Database["public"]["Enums"]["exam_status"];

// 화면이 들고 있는 모양: 숫자 칸은 입력 중인 글 그대로(빈 칸, "1." 등), 줄마다 React용 key.
// 번호(id)가 없는 줄은 새 줄이다. 저장하면 서버가 다시 읽은 설정(번호 포함)으로 통째로 바꿔 끼운다.
type RubricF = { key: string; id: number | null; name: string; description: string; points: string; aiSuggested: boolean };
type FollowupF = { key: string; id: number | null; kind: FollowupKind; body: string };
type SubF = {
  key: string;
  id: number | null;
  prompt: string;
  charLimit: string;
  bundle: Bundle | null;
  aiQuestionLimit: string;
  rubric: RubricF[];
  commonFollowups: FollowupF[];
};
type QuestionF = { key: string; id: number | null; passage: string; subquestions: SubF[] };
type DocF = { title: string; durationMinutes: string; questions: QuestionF[] };

let seq = 0;
const newKey = () => `new-${++seq}`;
const keyOf = (prefix: string, id: number | null) => (id === null ? newKey() : `${prefix}-${id}`);

function toForm(doc: SetupDoc): DocF {
  return {
    title: doc.title,
    durationMinutes: String(doc.durationMinutes),
    questions: doc.questions.map((q) => ({
      key: keyOf("q", q.id),
      id: q.id,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        key: keyOf("s", s.id),
        id: s.id,
        prompt: s.prompt,
        charLimit: String(s.charLimit),
        bundle: s.bundle,
        aiQuestionLimit: String(s.aiQuestionLimit),
        rubric: s.rubric.map((r) => ({
          key: keyOf("r", r.id),
          id: r.id,
          name: r.name,
          description: r.description,
          points: String(r.points),
          aiSuggested: r.aiSuggested,
        })),
        commonFollowups: s.commonFollowups.map((f) => ({ key: keyOf("f", f.id), id: f.id, kind: f.kind, body: f.body })),
      })),
    })),
  };
}

const num = (s: string) => (s.trim() === "" ? Number.NaN : Number(s));

function fromForm(f: DocF): SetupDoc {
  return {
    title: f.title,
    durationMinutes: num(f.durationMinutes),
    questions: f.questions.map((q) => ({
      id: q.id,
      passage: q.passage,
      subquestions: q.subquestions.map((s) => ({
        id: s.id,
        prompt: s.prompt,
        charLimit: num(s.charLimit),
        bundle: s.bundle,
        aiQuestionLimit: num(s.aiQuestionLimit),
        rubric: s.rubric.map((r) => ({ id: r.id, name: r.name, description: r.description, points: num(r.points), aiSuggested: r.aiSuggested })),
        commonFollowups: s.commonFollowups.map((x) => ({ id: x.id, kind: x.kind, body: x.body })),
      })),
    })),
  };
}

const intOk = (s: string, min: number, max: number) => {
  const n = num(s);
  return Number.isSafeInteger(n) && n >= min && n <= max;
};
const pointsOk = (s: string) => {
  const n = num(s);
  return Number.isFinite(n) && n >= L.rubricPoints.min && n <= L.rubricPoints.max && Math.abs(n * 10 - Math.round(n * 10)) < 1e-9;
};

const emptyRubric = (): RubricF => ({ key: newKey(), id: null, name: "", description: "", points: "", aiSuggested: false });
/** 손대지 않은 빈 줄 (새 소문항에 처음 놓이는 줄 등). [AI로 나누기]는 이런 줄만 있으면 묻지 않고 바꿔 넣는다. */
const isBlankRubric = (r: RubricF) => r.name.trim() === "" && r.description.trim() === "" && r.points.trim() === "";
/** AI 제안 → 폼의 새 줄. 배점이 없으면 빈 칸이라 교수가 채우기 전에는 저장되지 않는다. 출처(aiSuggested)는 고쳐도 남는다. */
const suggestionRow = (it: RubricSuggestion): RubricF => ({
  key: newKey(),
  id: null,
  name: it.name,
  description: it.description,
  points: it.points === null ? "" : String(it.points),
  aiSuggested: true,
});

const emptySub = (): SubF => ({
  key: newKey(),
  id: null,
  prompt: "",
  charLimit: String(SUBQUESTION_DEFAULTS.charLimit),
  bundle: null,
  aiQuestionLimit: String(SUBQUESTION_DEFAULTS.aiQuestionLimit),
  rubric: [emptyRubric()],
  commonFollowups: [{ key: newKey(), id: null, kind: "reason", body: "" }],
});
const emptyQuestion = (): QuestionF => ({ key: newKey(), id: null, passage: "", subquestions: [emptySub()] });

function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

const inputCls = (ok = true) =>
  `rounded-md border bg-white px-3 py-2 outline-none focus:ring-2 disabled:bg-zinc-100 disabled:text-zinc-500 ${
    ok ? "border-zinc-300 focus:border-zinc-900 focus:ring-zinc-900/10" : "border-red-500 focus:border-red-600 focus:ring-red-600/10"
  }`;
const smallBtn = "rounded-md border border-zinc-300 px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-40";
const addBtn = "self-start rounded-md border border-dashed border-zinc-400 px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100";

/**
 * S1 작업 시간 (FRD 9절 "교수의 준비 시간"): 작성 중인 설정 화면이 보이는 동안 기록을 하나 연다. 숨겨지거나 닫히면 브라우저가 끝을 보낸다
 * (sendBeacon, 화면이 닫히는 중에도 간다). 다시 보이면 새 기록을 연다. [선택 완료]는 열린 기록 번호를 넘겨 서버가 끝을 적는다.
 * 잠깐 기다렸다 여는 것은 개발 모드의 효과 두 번 실행에 기록이 둘 생기지 않게 (채점 시간과 같은 방식).
 */
function useSetupSession(examId: number, enabled: boolean): () => number | null {
  const session = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      const id = session.current;
      session.current = null;
      if (id !== null) navigator.sendBeacon("/prof/setup-session/end", JSON.stringify({ examId, sessionId: id }));
    };
    const start = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        startSetupSessionAction({ examId })
          .then((r) => {
            if (alive && document.visibilityState === "visible") session.current = r.sessionId;
            else if (r.sessionId !== null) navigator.sendBeacon("/prof/setup-session/end", JSON.stringify({ examId, sessionId: r.sessionId }));
          })
          .catch(() => {}); // 기록을 못 열어도 설정은 된다
      }, 300);
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : (clearTimeout(timer), end()));
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", end);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", end);
      end();
    };
  }, [examId, enabled]);
  return useCallback(() => session.current, []);
}

export function SetupForm({
  examId,
  status,
  initial,
  rules,
  unfinishedAttempts,
  children,
}: {
  examId: number;
  status: ExamStatus;
  initial: SetupDoc;
  rules: Rulebook;
  unfinishedAttempts: number;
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
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <StatusPanel examId={examId} status={status} unfinishedAttempts={unfinishedAttempts} dirty={dirty} setupSessionId={setupSessionId} />
      {status === "checking" && <p className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">{profText.lockedChecking}</p>}
      {!editable && <p className="rounded-md bg-zinc-100 px-4 py-3 text-sm text-zinc-700">{profText.lockedReady(profText.examStatus[status])}</p>}

      {children}

      <section className="flex flex-wrap items-end gap-4 rounded-lg border border-zinc-200 bg-white p-5">
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-700">{profText.examTitleLabel}</span>
          <input
            value={form.title}
            maxLength={L.title}
            disabled={!canEditAll}
            onChange={(e) => edit((d) => void (d.title = e.target.value))}
            className={inputCls(form.title.trim() !== "")}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-700">{profText.durationLabel}</span>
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
        <section key={q.key} className="flex flex-col gap-4 rounded-lg border border-zinc-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{profText.question(qi + 1)}</h2>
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
                <button type="button" className={smallBtn} onClick={() => edit((d) => void d.questions.splice(qi, 1))}>
                  {profText.remove}
                </button>
              </div>
            )}
          </div>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-zinc-700">{profText.passageLabel}</span>
            <textarea
              rows={5}
              value={q.passage}
              maxLength={L.passage}
              disabled={!canEditAll}
              placeholder={profText.passagePlaceholder}
              onChange={(e) => edit((d) => void (d.questions[qi].passage = e.target.value))}
              className={inputCls()}
            />
          </label>

          {q.subquestions.map((s, si) => (
            <Subquestion
              key={s.key}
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
        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-4 border-t border-zinc-200 bg-zinc-50/95 px-4 py-3 backdrop-blur">
          <button
            type="submit"
            disabled={!valid || pending || !dirty}
            className="rounded-md bg-zinc-900 px-5 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-40"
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
  );
}

function Subquestion({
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
  const total = s.rubric.reduce((sum, r) => sum + (pointsOk(r.points) ? num(r.points) : 0), 0);
  const allowedKinds = s.bundle ? rules[s.bundle].followup_kinds : FOLLOWUP_KINDS;

  return (
    <div className="flex flex-col gap-4 rounded-md border border-zinc-200 bg-zinc-50 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{label}</h3>
        {canEditAll && (
          <div className="flex gap-1">
            <button type="button" className={smallBtn} disabled={isFirst} onClick={() => onMove(-1)}>
              {profText.moveUp}
            </button>
            <button type="button" className={smallBtn} disabled={isLast} onClick={() => onMove(1)}>
              {profText.moveDown}
            </button>
            <button type="button" className={smallBtn} onClick={onRemove}>
              {profText.remove}
            </button>
          </div>
        )}
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-zinc-700">{profText.promptLabel}</span>
        <textarea rows={3} value={s.prompt} maxLength={L.prompt} disabled={!canEditAll} onChange={(e) => edit((d) => void (d.prompt = e.target.value))} className={inputCls()} />
      </label>

      <div className="flex flex-wrap gap-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-700">{profText.charLimitLabel}</span>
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
            <span className="font-medium text-zinc-700">{profText.aiLimitLabel}</span>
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
        <legend className="mb-1 flex w-full items-baseline justify-between text-sm font-medium text-zinc-700">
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
              <button type="button" className={smallBtn} onClick={() => edit((d) => void d.rubric.splice(ri, 1))}>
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
        <legend className="mb-1 text-sm font-medium text-zinc-700">{profText.followupLabel}</legend>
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
                <button type="button" className={smallBtn} onClick={() => edit((d) => void d.commonFollowups.splice(fi, 1))}>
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
            onClick={() => edit((d) => void d.commonFollowups.push({ key: newKey(), id: null, kind: allowedKinds[0] ?? "reason", body: "" }))}
          >
            {profText.addFollowup}
          </button>
        )}
      </fieldset>
    </div>
  );
}

/**
 * [AI로 나누기] (FRD 4절): 교수가 쓴 채점 기준 문장을 AI가 항목으로 나눠 폼에 넣는다. 저장 전에는 기준이 아니다.
 * 넣는 것은 지금 폼의 글(문장·제시문·발문)이다. 지금 항목이 있으면 [바꿔 넣기 / 뒤에 덧붙이기]를 고르게 한다.
 * 실패하면 알림만 보이고 폼은 그대로다. 문장은 저장하지 않는다.
 */
function RubricSplit({ examId, passage, sub, edit }: { examId: number; passage: string; sub: SubF; edit: (fn: (draft: SubF) => void) => void }) {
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
        <span className="font-medium text-zinc-700">{profText.rubricSplitLabel}</span>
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

/** 소문항마다 묶음 고르기 (FRD 4절). 고른 묶음의 허용·금지를 규칙표 그대로 보여 준다. AI가 추천하지 않는다. */
function BundlePicker({ bundle, rules, disabled, onChange }: { bundle: Bundle | null; rules: Rulebook; disabled: boolean; onChange: (b: Bundle) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-zinc-700">{profText.bundleLabel}</legend>
      <div className="flex flex-wrap gap-2">
        {BUNDLES.map((b) => (
          <label
            key={b}
            className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900/20 ${
              bundle === b ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white hover:bg-zinc-100"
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
      <summary className="cursor-pointer text-zinc-600 hover:underline">{profText.typeGuide}</summary>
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

function MissingBox({ missing }: { missing: Missing[] }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-5 text-sm">
      <h2 className="mb-2 font-semibold">{profText.missingTitle}</h2>
      {missing.length === 0 ? (
        <p className="text-emerald-700">{profText.missingNone}</p>
      ) : (
        <ul className="list-disc pl-5 text-zinc-700">
          {missing.map((m, i) => (
            <li key={i}>{profText.missingLine(m)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
