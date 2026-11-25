"use client";

// 답안 작성 (응시 중). 자동 저장·타이머·제출은 useTimedSheet가 맡는다.
// 소문항 순서대로 풀기(view.sequence)면 열린 소문항까지만 보이고, 지금 소문항 아래 [이 소문항 내기]가 있다.
// 낸 소문항은 읽기 칸으로 보인다. 마지막 소문항을 내면 [제출]과 같다 (서버가 이어서 제출한다).
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { MAX_ANSWER_CHARS } from "@/lib/student/exam-core";
import type { StudentExamView } from "@/lib/student/exam";
import { PassageMarkdown } from "@/app/passage-markdown";

import { saveAnswerAction, submitAction, submitSubquestionAction } from "../actions";
import { t } from "../i18n";
import { useAwayLog } from "../use-away-log";
import { isSessionProblem, useTimedSheet, type Field, type SessionProblem } from "../use-timed-sheet";
import { AiPanel } from "./ai-panel";
import { FiveMinuteNotice, SessionBanner, StudentBar, SubmitFooter, barSave, saveStateLabel, type Text } from "./common";

type Subquestion = StudentExamView["questions"][number]["subquestions"][number];
type Sheet = ReturnType<typeof useTimedSheet>;

/** 소문항의 이름: 문항이 여럿이면 "문항 2 · 소문항 1", 하나면 "소문항 1". 진행 표시와 확인 줄이 같이 쓴다. */
function subLabel(view: StudentExamView, subquestionId: number, text: Text): string {
  for (const q of view.questions) {
    const s = q.subquestions.find((x) => x.subquestionId === subquestionId);
    if (s) return view.questions.length > 1 ? `${text.question(q.position)} · ${text.subquestion(s.position)}` : text.subquestion(s.position);
  }
  return "";
}

/**
 * 순서대로 풀기에서 다음 소문항이 열리면 그 자리로 옮기고 답안 칸에 커서를 둔다.
 * 진행 번호(current)가 바뀔 때만 한다: 처음 그릴 때와 새로 고침 때는 옮기지 않는다.
 */
function useFocusOpened(view: StudentExamView) {
  const current = view.sequence?.current ?? null;
  const seen = useRef(current);
  useEffect(() => {
    if (seen.current === current) return;
    seen.current = current;
    if (current === null) return;
    const subs = view.questions.flatMap((q) => q.subquestions.map((s, i) => ({ q, s, first: i === 0 })));
    const opened = subs.find((x) => x.s.state === "open");
    if (!opened) return;
    const target =
      opened.first && view.questions.length > 1
        ? document.getElementById(`question-${opened.q.position}`)
        : document.getElementById(`sub-${opened.s.subquestionId}`);
    target?.scrollIntoView({ block: "start" });
    document.getElementById(`answer-${opened.s.subquestionId}`)?.focus({ preventScroll: true });
  }, [current, view]);
}

export function AnswerSheet({ view }: { view: StudentExamView }) {
  const text = t(view.language);
  const subs = view.questions.flatMap((q) => q.subquestions);
  const sheet = useTimedSheet({
    initial: Object.fromEntries(subs.map((s) => [s.subquestionId, s.latestBody])),
    remainingSeconds: view.remainingSeconds ?? 0,
    save: saveAnswerAction,
    submit: submitAction,
  });
  const { fields, submit, left, locked, setLocked, problem, setProblem, timeUp, submitState, setSubmitState, lastSavedAt } = sheet;
  const onSessionProblem = (p: SessionProblem) => {
    setProblem(p);
    setLocked(true);
  };
  useFocusOpened(view);
  const sequence = view.sequence;
  // 순서대로 풀기: 아직 열리지 않은 소문항은 지시문 없이 번호만 온다. 그런 문항·소문항은 그리지 않는다.
  const shown = view.questions
    .map((q) => ({ ...q, subquestions: q.subquestions.filter((s) => s.state !== "upcoming") }))
    .filter((q) => q.subquestions.length > 0);
  const lastSubId = subs.at(-1)?.subquestionId;
  const openSub = subs.find((s) => s.state === "open");
  useAwayLog({ subquestionId: openSub?.subquestionId ?? null });
  // 맨 위 바의 저장 상태는 쓰는 칸만 모은다 (낸 칸은 더 저장하지 않는다)
  const save = barSave(
    subs.filter((s) => s.state === "open").map((s) => fields[s.subquestionId]),
    lastSavedAt,
  );
  const unopened = subs.filter((s) => s.state === "upcoming").length;

  return (
    <div className="flex flex-col">
      <StudentBar
        language={view.language}
        left={left}
        progress={sequence && sequence.current !== null ? { current: sequence.current, total: sequence.total } : null}
        save={save}
        unopened={unopened}
        timeUp={timeUp}
      />

      <div className="page max-w-3xl gap-8">
        {problem && <SessionBanner problem={problem} />}
        {!problem && <FiveMinuteNotice left={left} text={text} />}
        {timeUp && !problem && (
          <p role="alert" className="notice notice-warn">
            {text.timeUp} {text.timeUpSubmitting}
          </p>
        )}

        {sequence && (
          <section className="card flex flex-col gap-1 text-sm" aria-live="polite">
            <p className="text-base font-semibold tabular-nums">
              {sequence.current === null || !openSub
                ? text.sequenceDone(sequence.total)
                : text.sequenceProgress(sequence.current, sequence.total, subLabel(view, openSub.subquestionId, text))}
            </p>
            <p className="text-zinc-600">{text.sequenceNote}</p>
          </section>
        )}

        {shown.map((q) => (
          <div key={q.position} id={`question-${q.position}`} className="flex scroll-mt-20 flex-col gap-6">
            {view.questions.length > 1 && <h2 className="text-xl font-semibold">{text.question(q.position)}</h2>}
            {q.passage.trim() !== "" && (
              <section className="card">
                <h3 className="mb-2 text-sm text-zinc-600">{text.passage}</h3>
                <PassageMarkdown text={q.passage} className="leading-7" />
              </section>
            )}

            {q.subquestions.map((s) =>
              s.state === "submitted" ? (
                <SubmittedField key={s.subquestionId} sub={s} body={fields[s.subquestionId].body} materials={view.materials} text={text} onSessionProblem={onSessionProblem} />
              ) : (
                // 순서대로 풀기의 지금 소문항은 카드로 감싸 눈에 띄게 한다
                <div
                  key={s.subquestionId}
                  id={`sub-${s.subquestionId}`}
                  className={sequence ? "card flex scroll-mt-20 flex-col gap-4 border-l-4 border-l-brand-600" : "flex flex-col gap-4"}
                >
                  <AnswerField
                    sub={s}
                    field={fields[s.subquestionId]}
                    sheet={sheet}
                    materials={view.materials}
                    aiLocked={locked || problem !== null}
                    emphasize={sequence !== null}
                    text={text}
                    onSessionProblem={onSessionProblem}
                  />
                  {sequence && !timeUp && !problem && (
                    <LockFooter
                      subquestionId={s.subquestionId}
                      label={subLabel(view, s.subquestionId, text)}
                      isLast={s.subquestionId === lastSubId}
                      sheet={sheet}
                      text={text}
                      onSessionProblem={onSessionProblem}
                    />
                  )}
                </div>
              ),
            )}
          </div>
        ))}

        {/* 순서대로 풀기는 마지막 소문항을 내면 제출된다. 다 냈는데 아직 응시 중이면(제출이 중간에 끊김) [제출]을 다시 보인다. */}
        {!timeUp && !problem && (!sequence || sequence.current === null) && (
          <SubmitFooter
            state={submitState}
            setState={setSubmitState}
            onSubmit={() => submit("button")}
            labels={{ button: text.submitButton, confirm: text.submitConfirm, yes: text.submitYes, no: text.submitNo }}
            text={text}
          />
        )}
      </div>
    </div>
  );
}

/** 지시문 머리: 소문항 번호(+ 낸 표시)와 마크다운 지시문. 블록이 들어가므로 label 대신 aria-labelledby로 답안 칸과 묶는다. */
function PromptHead({ sub: s, emphasize, submitted, text }: { sub: Subquestion; emphasize: boolean; submitted: boolean; text: Text }) {
  return (
    <div id={`prompt-${s.subquestionId}`} className="flex scroll-mt-20 flex-col gap-1">
      <p className={submitted ? "flex items-center gap-2 text-base font-semibold text-zinc-600" : emphasize ? "text-lg font-semibold" : "font-semibold"}>
        {text.subquestion(s.position)}
        {submitted && <span className="badge">{text.sequenceSubmitted}</span>}
      </p>
      <PassageMarkdown text={s.prompt} className="leading-7" />
    </div>
  );
}

/** AI가 꺼진 소문항(A 묶음 등)의 AI 자리: 학생이 고장으로 여기지 않게 한 줄로 알린다. */
function AiOffLine({ text }: { text: Text }) {
  return <p className="rounded-md border border-dashed border-zinc-300 bg-zinc-50 px-4 py-3 text-sm text-zinc-600">{text.aiOff}</p>;
}

/** 소문항 하나: 답안 칸, 글자 수·저장 상태, (켜져 있으면) 시험 AI. */
function AnswerField(props: {
  sub: Subquestion;
  field: Field;
  sheet: Sheet;
  materials: StudentExamView["materials"];
  aiLocked: boolean;
  emphasize: boolean;
  text: Text;
  onSessionProblem: (p: SessionProblem) => void;
}) {
  const { sub: s, field: f, sheet, materials, aiLocked, emphasize, text, onSessionProblem } = props;
  const count = [...f.body].length;
  const stateLabel = saveStateLabel(text);
  return (
    <section className="flex flex-col gap-2">
      <PromptHead sub={s} emphasize={emphasize} submitted={false} text={text} />
      <textarea
        id={`answer-${s.subquestionId}`}
        aria-labelledby={`prompt-${s.subquestionId}`}
        // 서버가 받는 최대 길이. 넘기면 저장이 계속 실패하고 버튼 제출이 막힌다 (분량 제한 경고는 따로 보여 준다).
        maxLength={MAX_ANSWER_CHARS}
        value={f.body}
        readOnly={sheet.locked}
        onChange={(e) => sheet.edit(s.subquestionId, e.target.value, false)}
        onPaste={() => sheet.markPasted(s.subquestionId)}
        onBlur={() => sheet.save(s.subquestionId)}
        rows={10}
        className="input w-full p-3 text-base leading-7 read-only:bg-zinc-100"
      />
      <div className="flex justify-between text-sm">
        <span className={`tabular-nums ${count > s.charLimit ? "text-red-700" : "text-zinc-600"}`}>
          {text.charCount(count, s.charLimit)}
          {count > s.charLimit && ` · ${text.overLimit}`}
        </span>
        <span className={f.state === "failed" ? "text-red-700" : "text-zinc-600"} aria-live="polite">
          {stateLabel[f.state]}
        </span>
      </div>
      {s.aiScope.enabled ? (
        <AiPanel
          subquestionId={s.subquestionId}
          initialTurns={s.turns}
          initialLeft={s.aiQuestionsLeft}
          limit={s.aiQuestionLimit}
          scope={s.aiScope}
          materials={materials}
          locked={aiLocked}
          text={text}
          onSessionProblem={onSessionProblem}
        />
      ) : (
        <AiOffLine text={text} />
      )}
    </section>
  );
}

/** 낸 소문항 (순서대로 풀기): 답은 내용 높이만큼의 읽기 칸, 글자 수·저장 상태는 숨기고, AI 대화는 접어 둔다. */
function SubmittedField(props: { sub: Subquestion; body: string; materials: StudentExamView["materials"]; text: Text; onSessionProblem: (p: SessionProblem) => void }) {
  const { sub: s, body, materials, text, onSessionProblem } = props;
  return (
    <section className="flex flex-col gap-2">
      <PromptHead sub={s} emphasize={false} submitted text={text} />
      <p
        id={`answer-${s.subquestionId}`}
        aria-labelledby={`prompt-${s.subquestionId}`}
        className="whitespace-pre-wrap rounded-lg border border-zinc-200 bg-zinc-100 p-3 text-base leading-7 text-zinc-700"
      >
        {body}
      </p>
      {s.turns.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-zinc-600">{text.aiShowTurns(s.turns.length)}</summary>
          <div className="mt-2">
            <AiPanel
              subquestionId={s.subquestionId}
              initialTurns={s.turns}
              initialLeft={s.aiQuestionsLeft}
              limit={s.aiQuestionLimit}
              scope={s.aiScope}
              materials={materials}
              locked
              text={text}
              onSessionProblem={onSessionProblem}
            />
          </div>
        </details>
      )}
    </section>
  );
}

/**
 * [이 소문항 내기] (순서대로 풀기). 확인을 한 번 더 받고, 그 칸의 저장 전 글을 먼저 보낸 뒤 잠근다.
 * 확인 줄은 [계속 쓰기]에 커서를 둔다: 더블클릭·Enter 한 번으로 내지 않게.
 * 성공하면 서버가 화면을 다시 그린다 (다음 소문항이 열리거나, 마지막이면 확인 질문으로). 누르는 동안 버튼을 막아 두 번 가지 않게 한다.
 */
function LockFooter(props: { subquestionId: number; label: string; isLast: boolean; sheet: Sheet; text: Text; onSessionProblem: (p: SessionProblem) => void }) {
  const { subquestionId, label, isLast, sheet, text, onSessionProblem } = props;
  const router = useRouter();
  const [state, setState] = useState<"idle" | "confirm" | "submitting" | "failed" | "saveFailed">("idle");
  const chars = [...(sheet.fields[subquestionId]?.body ?? "")].length;

  const lock = async () => {
    setState("submitting");
    const saved = await sheet.flushThen(subquestionId, async () => {
      let r;
      try {
        r = await submitSubquestionAction({ subquestionId });
      } catch {
        setState("failed");
        return;
      }
      if (r.ok) return; // 서버가 화면을 다시 그린다
      if (isSessionProblem(r)) return onSessionProblem(r.reason);
      if (r.reason === "subquestion_closed" || r.reason === "wrong_stage" || r.reason === "past_deadline") {
        router.refresh();
        return;
      }
      setState("failed");
    });
    if (!saved) setState("saveFailed");
  };

  return (
    <div className="flex flex-col gap-3 border-t border-zinc-200 pt-4">
      {isLast && <p className="notice notice-warn">{text.lockLastNote}</p>}
      {state === "confirm" ? (
        <>
          {chars === 0 && <p className="notice notice-warn">{text.lockEmpty}</p>}
          <p className="font-medium">{text.lockConfirm(label, chars)}</p>
          <div className="flex gap-3">
            <button type="button" onClick={lock} className="btn btn-primary">
              {text.lockYes}
            </button>
            <button type="button" autoFocus onClick={() => setState("idle")} className="btn btn-secondary">
              {text.submitNo}
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          disabled={state === "submitting" || sheet.locked}
          onClick={() => setState("confirm")}
          className="btn btn-primary self-start px-5 py-2.5 text-base"
        >
          {state === "submitting" ? text.submitting : text.lockButton}
        </button>
      )}
      {state === "failed" && (
        <p role="alert" className="text-sm text-red-700">
          {text.lockFailed}
        </p>
      )}
      {state === "saveFailed" && (
        <p role="alert" className="text-sm text-red-700">
          {text.lockSaveFailed}
        </p>
      )}
    </div>
  );
}
