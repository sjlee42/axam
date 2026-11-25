"use client";

// 확인 질문 (시험 전체 3회, 회차마다 5분, AI 꺼짐). 한 번에 한 회차만 보인다.
//   준비 화면: 질문을 만드는 동안 (1회차 전에는 시작 안내 한 줄). 질문이 들어가면 서버가 그 회차의 5분을 시작하고 화면을 다시 그린다.
//   회차 화면: "확인 질문 1 / 3", 인용한 내 답안 문장, 질문, 답 칸, 이 질문 남은 시간. [이 답 내기] → 확인 → 다음 질문 준비 화면.
//   시간이 끝나면 그 회차를 자동으로 내고 넘어간다. 3회차를 내면 번역 확인(외국어 응시) 또는 완료로 간다.
import { useState } from "react";

import { PassageMarkdown } from "@/app/passage-markdown";
import { MAX_FOLLOWUP_CHARS } from "@/lib/student/followup-core";
import type { StudentExamView } from "@/lib/student/exam";

import { saveFollowupAnswerAction, submitFollowupRoundAction } from "../actions";
import type { PrepareResponse } from "../followup/route";
import { t, type Lang } from "../i18n";
import { useAwayLog } from "../use-away-log";
import { usePollPrepare, type PollStep } from "../use-poll-prepare";
import { isSessionProblem, useTimedSheet, type SessionProblem } from "../use-timed-sheet";
import { SessionBanner, StudentBar, SubmitFooter, barSave, saveStateLabel } from "./common";

type RoundView = Extract<NonNullable<StudentExamView["followup"]>, { stage: "round" }>;

/** 회차 화면의 빨간 시계: 마지막 1분 (회차가 처음부터 5분이라 응시 화면의 5분 기준을 쓰지 않는다). */
const ROUND_RED_AT_SECONDS = 60;

/** 질문을 만드는 동안. 준비되면(서버가 회차를 시작하면) 화면을 다시 그린다. nextRound가 바뀌면 새로 그려지도록 key로 쓴다. */
export function FollowupPreparing({ language, nextRound, total }: { language: Lang | null; nextRound: number; total: number }) {
  const text = t(language);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [slow, setSlow] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useAwayLog({ round: nextRound });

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
    // 아직 못 만들었다(AI 장애이고 공통 질문도 없음) 또는 네트워크 실패: 잠시 뒤 다시
    setSlow(true);
    return "retry";
  });

  return (
    <div className="page max-w-3xl gap-4">
      <div className="flex flex-col gap-1">
        <p className="text-xs font-semibold text-zinc-600 tabular-nums">{text.followupRound(nextRound, total)}</p>
        <h1>{text.followupTitle}</h1>
      </div>
      {nextRound === 1 && <p className="notice">{text.followupStartNotice}</p>}
      {problem ? (
        <SessionBanner problem={problem} />
      ) : blocked ? (
        <p role="alert" className="notice notice-error">
          {text.requestBlocked}
        </p>
      ) : (
        <>
          <p role="status" className="flex items-center gap-2 text-sm text-zinc-600">
            <span className="size-4 shrink-0 rounded-full border-2 border-zinc-300 border-t-brand-600 motion-safe:animate-spin" aria-hidden />
            {nextRound === 1 ? text.followupPreparing : text.followupMaking}
          </p>
          {slow && <p className="text-sm text-zinc-600">{text.followupPreparingSlow}</p>}
        </>
      )}
    </div>
  );
}

/** 확인 질문 한 회차 (AI 꺼짐). 인용한 답안 문장은 원문 그대로, 질문과 소문항 지시문은 응시 언어로 보인다. */
export function FollowupRound({ view, round }: { view: StudentExamView; round: RoundView }) {
  const text = t(view.language);
  const id = round.round; // 답 칸은 하나: 열쇠를 회차 번호로 둔다
  useAwayLog({ round: round.round });
  const sheet = useTimedSheet({
    initial: { [id]: round.latestBody },
    remainingSeconds: round.remainingSeconds,
    save: (input) => saveFollowupAnswerAction({ round: input.subquestionId, body: input.body, pasted: input.pasted }),
    submit: (mode) => submitFollowupRoundAction({ round: round.round, mode }),
  });
  const { fields, submit, left, problem, timeUp, submitState, setSubmitState, lastSavedAt } = sheet;
  const f = fields[id];
  const stateLabel = saveStateLabel(text);
  const last = round.round >= round.total;

  return (
    <div className="flex flex-col">
      <StudentBar
        language={view.language}
        left={left}
        save={barSave([f], lastSavedAt)}
        timeUp={timeUp}
        warnTen={false}
        redAt={ROUND_RED_AT_SECONDS}
        timeLabel={text.followupRemaining}
      />

      <div className="page max-w-3xl gap-6">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold text-zinc-600 tabular-nums">{text.followupRound(round.round, round.total)}</p>
          <h1>{text.followupTitle}</h1>
          <p className="text-sm text-zinc-600">{text.followupIntro}</p>
        </div>
        {problem && <SessionBanner problem={problem} />}
        {timeUp && !problem && (
          <p role="alert" className="notice notice-warn">
            {text.timeUp} {text.timeUpSubmitting}
          </p>
        )}

        <section className="card flex flex-col gap-4 border-l-4 border-l-brand-600">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold text-zinc-600">
              {round.manyQuestions && `${text.question(round.questionPosition)} · `}
              {text.subquestion(round.position)}
            </p>
            <PassageMarkdown text={round.prompt} className="text-[0.9375rem] leading-7 text-zinc-700" />
          </div>
          {round.quote !== null && (
            <blockquote className="flex flex-col gap-1 border-l-2 border-zinc-300 pl-3">
              <p className="text-xs font-semibold text-zinc-600">{text.followupQuoteLabel}</p>
              <p className="max-w-[40rem] text-[0.9375rem] leading-7 whitespace-pre-wrap text-ink">{round.quote}</p>
            </blockquote>
          )}
          <p id={`followup-q-${id}`} className="max-w-[40rem] text-lg leading-7 font-semibold text-ink">
            {round.question}
          </p>
          <div className="flex flex-col gap-1">
            <label htmlFor={`followup-${id}`} className="text-xs font-semibold text-zinc-600">
              {text.followupAnswerLabel}
            </label>
            <textarea
              id={`followup-${id}`}
              aria-describedby={`followup-q-${id}`}
              maxLength={MAX_FOLLOWUP_CHARS}
              value={f.body}
              readOnly={sheet.locked}
              onChange={(e) => sheet.edit(id, e.target.value, false)}
              onPaste={() => sheet.markPasted(id)}
              onBlur={() => sheet.save(id)}
              rows={7}
              className="input w-full p-3 text-base leading-7 read-only:bg-zinc-100"
            />
            <span className={`self-end text-sm ${f.state === "failed" ? "text-red-700" : "text-zinc-600"}`} aria-live="polite">
              {stateLabel[f.state]}
            </span>
          </div>
        </section>

        {last && !timeUp && <p className="notice notice-warn">{text.followupLastNote}</p>}
        {!timeUp && !problem && (
          <SubmitFooter
            state={submitState}
            setState={setSubmitState}
            onSubmit={() => submit("button")}
            labels={{ button: text.followupSubmitButton, confirm: text.followupSubmitConfirm, yes: text.lockYes, no: text.followupSubmitNo }}
            text={text}
          />
        )}
      </div>
    </div>
  );
}
