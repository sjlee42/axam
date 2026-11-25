"use client";

// 답안 작성 (응시 중). 자동 저장·타이머·제출은 useTimedSheet가 맡는다.
// 소문항 순서대로 풀기(view.sequence)면 열린 소문항까지만 보이고, 지금 소문항 아래 [이 소문항 내기]가 있다.
// 낸 소문항은 읽기만 된다. 마지막 소문항을 내면 [제출]과 같다 (서버가 이어서 제출한다).
import { useRouter } from "next/navigation";
import { useState } from "react";

import { MAX_ANSWER_CHARS } from "@/lib/student/exam-core";
import type { StudentExamView } from "@/lib/student/exam";
import { PassageMarkdown } from "@/app/passage-markdown";

import { saveAnswerAction, submitAction, submitSubquestionAction } from "../actions";
import { t } from "../i18n";
import { isSessionProblem, useTimedSheet, type Field, type SessionProblem } from "../use-timed-sheet";
import { AiPanel } from "./ai-panel";
import { SessionBanner, StudentBar, SubmitFooter, saveStateLabel, type Text } from "./common";

type Subquestion = StudentExamView["questions"][number]["subquestions"][number];
type Sheet = ReturnType<typeof useTimedSheet>;

export function AnswerSheet({ view }: { view: StudentExamView }) {
  const text = t(view.language);
  const subs = view.questions.flatMap((q) => q.subquestions);
  const sheet = useTimedSheet({
    initial: Object.fromEntries(subs.map((s) => [s.subquestionId, s.latestBody])),
    remainingSeconds: view.remainingSeconds ?? 0,
    save: saveAnswerAction,
    submit: submitAction,
  });
  const { fields, submit, left, locked, setLocked, problem, setProblem, timeUp, submitState, setSubmitState } = sheet;
  const onSessionProblem = (p: SessionProblem) => {
    setProblem(p);
    setLocked(true);
  };
  const sequence = view.sequence;
  // 순서대로 풀기: 아직 열리지 않은 소문항은 지시문 없이 번호만 온다. 그런 문항·소문항은 그리지 않는다.
  const shown = view.questions
    .map((q) => ({ ...q, subquestions: q.subquestions.filter((s) => s.state !== "upcoming") }))
    .filter((q) => q.subquestions.length > 0);
  const lastSubId = subs.at(-1)?.subquestionId;

  return (
    <div className="flex flex-col">
      <StudentBar language={view.language} left={left} />

      <div className="page max-w-3xl gap-8">
        {problem && <SessionBanner problem={problem} />}
        {timeUp && !problem && (
          <p role="alert" className="notice notice-warn">
            {text.timeUp} {text.timeUpSubmitting}
          </p>
        )}

        {sequence && (
          <section className="card flex flex-col gap-1 text-sm" aria-live="polite">
            <p className="text-base font-semibold">
              {sequence.current === null ? text.sequenceDone(sequence.total) : text.sequenceProgress(sequence.current, sequence.total)}
            </p>
            <p className="text-zinc-600">{text.sequenceNote}</p>
          </section>
        )}

        {shown.map((q) => (
          <div key={q.position} className="flex flex-col gap-6">
            {view.questions.length > 1 && <h2 className="text-xl font-semibold">{text.question(q.position)}</h2>}
            {q.passage.trim() !== "" && (
              <section className="card">
                <h3 className="mb-2 text-sm text-zinc-500">{text.passage}</h3>
                <PassageMarkdown text={q.passage} className="leading-7" />
              </section>
            )}

            {q.subquestions.map((s) => (
              <div key={s.subquestionId} className="flex flex-col gap-3">
                <AnswerField
                  sub={s}
                  field={fields[s.subquestionId]}
                  sheet={sheet}
                  materials={view.materials}
                  aiLocked={locked || problem !== null || s.state === "submitted"}
                  text={text}
                  onSessionProblem={onSessionProblem}
                />
                {sequence && s.state === "open" && !timeUp && !problem && (
                  <LockFooter subquestionId={s.subquestionId} isLast={s.subquestionId === lastSubId} sheet={sheet} text={text} onSessionProblem={onSessionProblem} />
                )}
              </div>
            ))}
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

/** 소문항 하나: 답안 칸, 글자 수·저장 상태, (켜져 있으면) 시험 AI. */
function AnswerField(props: {
  sub: Subquestion;
  field: Field;
  sheet: Sheet;
  materials: StudentExamView["materials"];
  aiLocked: boolean;
  text: Text;
  onSessionProblem: (p: SessionProblem) => void;
}) {
  const { sub: s, field: f, sheet, materials, aiLocked, text, onSessionProblem } = props;
  const count = [...f.body].length;
  const stateLabel = saveStateLabel(text);
  const submitted = s.state === "submitted";
  return (
    <section className="flex flex-col gap-2">
      {/* 지시문은 마크다운(표)을 받는다. 블록이 들어가므로 label 대신 제목 + aria-labelledby로 묶는다. */}
      <div id={`prompt-${s.subquestionId}`} className="flex flex-col gap-1">
        <p className="font-semibold">
          {text.subquestion(s.position)}
          {submitted && <span className="ml-2 text-sm font-normal text-zinc-500">{text.sequenceSubmitted}</span>}
        </p>
        <PassageMarkdown text={s.prompt} className="leading-7" />
      </div>
      <textarea
        id={`answer-${s.subquestionId}`}
        aria-labelledby={`prompt-${s.subquestionId}`}
        // 서버가 받는 최대 길이. 넘기면 저장이 계속 실패하고 버튼 제출이 막힌다 (분량 제한 경고는 따로 보여 준다).
        maxLength={MAX_ANSWER_CHARS}
        value={f.body}
        readOnly={sheet.locked || submitted}
        onChange={(e) => sheet.edit(s.subquestionId, e.target.value, false)}
        onPaste={() => sheet.markPasted(s.subquestionId)}
        onBlur={() => sheet.save(s.subquestionId)}
        rows={10}
        className="input w-full p-3 text-base leading-7 read-only:bg-zinc-100"
      />
      <div className="flex justify-between text-sm">
        <span className={count > s.charLimit ? "text-red-700" : "text-zinc-600"}>
          {text.charCount(count, s.charLimit)}
          {count > s.charLimit && ` · ${text.overLimit}`}
        </span>
        <span className={f.state === "failed" ? "text-red-700" : "text-zinc-500"} aria-live="polite">
          {stateLabel[f.state]}
        </span>
      </div>
      {s.aiScope.enabled && (
        <AiPanel
          subquestionId={s.subquestionId}
          initialTurns={s.turns}
          initialLeft={s.aiQuestionsLeft}
          materials={materials}
          locked={aiLocked}
          text={text}
          onSessionProblem={onSessionProblem}
        />
      )}
    </section>
  );
}

/**
 * [이 소문항 내기] (순서대로 풀기). 확인을 한 번 더 받고, 그 칸의 저장 전 글을 먼저 보낸 뒤 잠근다.
 * 성공하면 서버가 화면을 다시 그린다 (다음 소문항이 열리거나, 마지막이면 확인 질문으로). 누르는 동안 버튼을 막아 두 번 가지 않게 한다.
 */
function LockFooter(props: { subquestionId: number; isLast: boolean; sheet: Sheet; text: Text; onSessionProblem: (p: SessionProblem) => void }) {
  const { subquestionId, isLast, sheet, text, onSessionProblem } = props;
  const router = useRouter();
  const [state, setState] = useState<"idle" | "confirm" | "submitting" | "failed" | "saveFailed">("idle");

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
    <div className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-zinc-50 p-4">
      {isLast && <p className="text-sm text-zinc-600">{text.lockLastNote}</p>}
      {state === "confirm" ? (
        <>
          <p className="font-medium">{text.lockConfirm}</p>
          <div className="flex gap-3">
            <button type="button" autoFocus onClick={lock} className="btn btn-primary">
              {text.lockYes}
            </button>
            <button type="button" onClick={() => setState("idle")} className="btn btn-secondary">
              {text.submitNo}
            </button>
          </div>
        </>
      ) : (
        <button type="button" disabled={state === "submitting" || sheet.locked} onClick={() => setState("confirm")} className="btn btn-primary self-start">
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
          {text.submitSaveFailed}
        </p>
      )}
    </div>
  );
}
