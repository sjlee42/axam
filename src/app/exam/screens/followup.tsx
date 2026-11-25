"use client";

// 확인 질문: 제출 직후 준비 화면, 그다음 10분 답하기 (AI 꺼짐).
import { useState } from "react";

import { MAX_FOLLOWUP_CHARS } from "@/lib/student/followup-core";
import type { StudentExamView } from "@/lib/student/exam";

import { saveFollowupAnswerAction, submitFollowupAction } from "../actions";
import type { PrepareResponse } from "../followup/route";
import { t, type Lang } from "../i18n";
import { usePollPrepare, type PollStep } from "../use-poll-prepare";
import { isSessionProblem, useTimedSheet, type Field, type SessionProblem } from "../use-timed-sheet";
import { SessionBanner, StudentBar, SubmitFooter, saveStateLabel, type Text } from "./common";

type FollowupItem = NonNullable<StudentExamView["followup"]>["items"][number];
type Sheet = ReturnType<typeof useTimedSheet>;

/** 제출 직후: 확인 질문을 준비한다 (소문항마다 동시에 만든다). 준비되면 서버가 10분을 시작하고 화면을 다시 그린다. */
export function FollowupPreparing({ language }: { language: Lang | null }) {
  const text = t(language);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [slow, setSlow] = useState(false);
  const [blocked, setBlocked] = useState(false);

  usePollPrepare<PrepareResponse>("/exam/followup", undefined, (r): PollStep => {
    if (r?.ok && r.ready) return "refresh";
    if (r && isSessionProblem(r)) {
      setProblem(r.reason);
      return "done";
    }
    if (r && !r.ok && r.reason === "wrong_stage") return "refresh";
    // 서버가 이 화면의 요청을 막았다(접속 주소 설정 문제). 다시 불러도 같으므로 멈추고 알린다.
    if (r && !r.ok && r.reason === "forbidden") {
      setBlocked(true);
      return "done";
    }
    // 아직 못 만든 칸이 있다(AI 장애, 공통 질문 없음) 또는 네트워크 실패: 잠시 뒤 다시
    setSlow(true);
    return "retry";
  });

  return (
    <div className="page max-w-3xl gap-3">
      {problem ? (
        <SessionBanner problem={problem} />
      ) : blocked ? (
        <p role="alert" className="notice notice-error">
          {text.requestBlocked}
        </p>
      ) : (
        <>
          <p aria-live="polite">{text.followupPreparing}</p>
          {slow && <p className="text-sm text-zinc-600">{text.followupPreparingSlow}</p>}
        </>
      )}
    </div>
  );
}

/** 확인 질문 10분 (AI 꺼짐). 인용한 답안 문장은 원문 그대로, 질문은 응시 언어로 보인다. */
export function FollowupSheet({ view }: { view: StudentExamView }) {
  const text = t(view.language);
  const items = view.followup?.items ?? [];
  const sheet = useTimedSheet({
    initial: Object.fromEntries(items.map((i) => [i.subquestionId, i.latestBody])),
    remainingSeconds: view.followup?.remainingSeconds ?? 0,
    save: saveFollowupAnswerAction,
    submit: submitFollowupAction,
  });
  const { fields, submit, left, problem, timeUp, submitState, setSubmitState } = sheet;
  const manyQuestions = new Set(items.map((i) => i.questionPosition)).size > 1;

  return (
    <div className="flex flex-col">
      <StudentBar language={view.language} left={left} warnTen={false} />

      <div className="page max-w-3xl gap-8">
        <div className="flex flex-col gap-1">
          <h1>{text.followupTitle}</h1>
          <p className="text-sm text-zinc-600">{text.followupIntro}</p>
        </div>
        {problem && <SessionBanner problem={problem} />}
        {timeUp && !problem && (
          <p role="alert" className="notice notice-warn">
            {text.timeUp} {text.timeUpSubmitting}
          </p>
        )}

        {items.map((item) => (
          <FollowupField key={item.subquestionId} item={item} field={fields[item.subquestionId]} sheet={sheet} manyQuestions={manyQuestions} text={text} />
        ))}

        {!timeUp && !problem && (
          <SubmitFooter
            state={submitState}
            setState={setSubmitState}
            onSubmit={() => submit("button")}
            labels={{ button: text.followupSubmitButton, confirm: text.followupSubmitConfirm, yes: text.submitYes, no: text.followupSubmitNo }}
            text={text}
          />
        )}
      </div>
    </div>
  );
}

/** 확인 질문 하나: 인용한 답안 문장, 질문, 답 칸, 저장 상태. */
function FollowupField(props: { item: FollowupItem; field: Field; sheet: Sheet; manyQuestions: boolean; text: Text }) {
  const { item, field: f, sheet, manyQuestions, text } = props;
  const stateLabel = saveStateLabel(text);
  return (
    <section className="flex flex-col gap-3">
      <h2>
        {manyQuestions && `${text.question(item.questionPosition)} · `}
        {text.subquestion(item.position)}. <span className="font-normal text-zinc-600">{item.prompt}</span>
      </h2>
      {item.quote !== null && (
        <blockquote className="rounded-md border-l-4 border-brand-300 bg-white p-3 leading-7">
          <p className="mb-1 text-xs font-semibold text-zinc-500">{text.followupQuoteLabel}</p>
          {item.quote}
        </blockquote>
      )}
      <label htmlFor={`followup-${item.subquestionId}`} className="leading-7 font-medium">
        {item.question}
      </label>
      <textarea
        id={`followup-${item.subquestionId}`}
        maxLength={MAX_FOLLOWUP_CHARS}
        value={f.body}
        readOnly={sheet.locked}
        onChange={(e) => sheet.edit(item.subquestionId, e.target.value, false)}
        onPaste={() => sheet.markPasted(item.subquestionId)}
        onBlur={() => sheet.save(item.subquestionId)}
        rows={6}
        className="input w-full p-3 text-base leading-7 read-only:bg-zinc-100"
      />
      <span className={`self-end text-sm ${f.state === "failed" ? "text-red-700" : "text-zinc-500"}`} aria-live="polite">
        {stateLabel[f.state]}
      </span>
    </section>
  );
}
