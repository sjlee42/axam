"use client";

// 답안 작성 (응시 중). 자동 저장·타이머·제출은 useTimedSheet가 맡는다.
import { MAX_ANSWER_CHARS } from "@/lib/student/exam-core";
import type { StudentExamView } from "@/lib/student/exam";
import { PassageMarkdown } from "@/app/passage-markdown";

import { saveAnswerAction, submitAction } from "../actions";
import { t } from "../i18n";
import { useTimedSheet, type Field, type SessionProblem } from "../use-timed-sheet";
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

        {view.questions.map((q, qi) => (
          <div key={qi} className="flex flex-col gap-6">
            {view.questions.length > 1 && <h2 className="text-xl font-semibold">{text.question(q.position)}</h2>}
            <section className="card">
              <h3 className="mb-2 text-sm text-zinc-500">{text.passage}</h3>
              <PassageMarkdown text={q.passage} className="leading-7" />
            </section>

            {q.subquestions.map((s) => (
              <AnswerField
                key={s.subquestionId}
                sub={s}
                field={fields[s.subquestionId]}
                sheet={sheet}
                materials={view.materials}
                aiLocked={locked || problem !== null}
                text={text}
                onSessionProblem={onSessionProblem}
              />
            ))}
          </div>
        ))}

        {!timeUp && !problem && (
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
  return (
    <section className="flex flex-col gap-2">
      <label htmlFor={`answer-${s.subquestionId}`} className="font-semibold">
        {text.subquestion(s.position)}. <span className="font-normal">{s.prompt}</span>
      </label>
      <textarea
        id={`answer-${s.subquestionId}`}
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
