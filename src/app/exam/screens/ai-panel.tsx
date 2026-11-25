"use client";

// 시험 AI (소문항마다). 질문은 route(/exam/ask)로, 거절 신고는 서버 액션으로 보낸다.
import { useState } from "react";

import { MAX_QUESTION_CHARS } from "@/lib/student/ask-core";
import type { AskResult, StudentExamView } from "@/lib/student/exam";

import { reportRefusalAction, type ActionResult } from "../actions";
import type { AskResponse } from "../ask/route";
import { citedLabel } from "../cited";
import { postJson } from "../post-json";
import type { Forbidden } from "../student-route";
import { isSessionProblem, type SessionProblem } from "../use-timed-sheet";
import type { Text } from "./common";

type Turn = StudentExamView["questions"][number]["subquestions"][number]["turns"][number];
type Materials = StudentExamView["materials"];
type AskFailure = Extract<AskResult, { ok: false }>["reason"] | Forbidden["reason"];

/** 질문이 받아지지 않은 까닭을 학생 문구로. */
function askFailureNotice(reason: AskFailure, text: Text): string {
  switch (reason) {
    case "no_questions_left":
      return text.aiNoneLeft;
    case "ai_off":
      return text.aiOff;
    case "busy":
      return text.aiBusy;
    case "turn_limit":
      return text.aiTurnLimit;
    case "subquestion_closed":
      return text.subquestionClosed;
    case "past_deadline":
    case "wrong_stage":
      return text.aiPastDeadline;
    case "forbidden":
      return text.requestBlocked;
    case "invalid_input":
      return text.aiQuestionInvalid(MAX_QUESTION_CHARS);
    default:
      return text.aiUnavailable;
  }
}

export function AiPanel(props: {
  subquestionId: number;
  initialTurns: Turn[];
  initialLeft: number;
  materials: Materials;
  locked: boolean;
  text: Text;
  onSessionProblem: (p: SessionProblem) => void;
}) {
  const { subquestionId, materials, locked, text, onSessionProblem } = props;
  const [turns, setTurns] = useState(props.initialTurns);
  const [left, setLeft] = useState(props.initialLeft);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reportFailed, setReportFailed] = useState<number | null>(null);

  async function ask() {
    const q = question.trim();
    if (!q || q.length > MAX_QUESTION_CHARS) {
      setNotice(text.aiQuestionInvalid(MAX_QUESTION_CHARS));
      return;
    }
    setPending(true);
    setNotice(null);
    const unavailable: AskResponse = { ok: false, reason: "ai_unavailable" };
    const r =
      (await postJson<AskResponse>("/exam/ask", {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subquestionId, question: q }),
      })) ?? unavailable;
    setPending(false);
    if (r.ok) {
      setTurns((prev) => [...prev, r.turn]);
      setLeft(r.aiQuestionsLeft);
      setQuestion("");
      if (r.turn.outcome === "failed") setNotice(text.aiUnavailable);
      return;
    }
    if (isSessionProblem(r)) {
      onSessionProblem(r.reason);
      return;
    }
    if (r.reason === "no_questions_left") setLeft(0);
    setNotice(askFailureNotice(r.reason, text));
  }

  async function report(turnNo: number) {
    setReportFailed(null);
    let r: ActionResult | null = null;
    try {
      r = await reportRefusalAction({ subquestionId, turnNo });
    } catch {
      r = null;
    }
    if (r?.ok) {
      setTurns((prev) => prev.map((x) => (x.turnNo === turnNo ? { ...x, reported: true } : x)));
      return;
    }
    if (r && isSessionProblem(r)) {
      onSessionProblem(r.reason);
      return;
    }
    setReportFailed(turnNo);
  }

  const canAsk = !locked && !pending && left > 0;

  return (
    <div className="flex flex-col gap-3 rounded-md border border-zinc-200 bg-zinc-50 p-4">
      <div className="flex items-baseline justify-between">
        <h4 className="text-sm font-semibold">{text.aiPanelTitle}</h4>
        <span className="text-sm text-zinc-600">{text.aiLeft(left)}</span>
      </div>

      {turns.length > 0 && (
        <ol className="flex flex-col gap-3">
          {turns.map((turn) => (
            <AiTurnItem
              key={turn.turnNo}
              turn={turn}
              materials={materials}
              locked={locked}
              reportFailed={reportFailed === turn.turnNo}
              onReport={() => report(turn.turnNo)}
              text={text}
            />
          ))}
        </ol>
      )}

      {!locked &&
        (left > 0 ? (
          <AiAskForm question={question} setQuestion={setQuestion} pending={pending} canAsk={canAsk} onAsk={() => void ask()} text={text} />
        ) : (
          <p className="text-sm text-zinc-600">{text.aiNoneLeft}</p>
        ))}
      {notice && (
        <p role="status" className="text-sm text-amber-800">
          {notice}
        </p>
      )}
    </div>
  );
}

/** 대화 한 번: 학생 질문, AI 답(또는 거절·실패), 인용 위치, 거절이면 [신고]. */
function AiTurnItem(props: { turn: Turn; materials: Materials; locked: boolean; reportFailed: boolean; onReport: () => void; text: Text }) {
  const { turn, materials, locked, reportFailed, onReport, text } = props;
  return (
    <li className="flex flex-col gap-1 text-sm">
      <p>
        <span className="font-medium text-zinc-500">{text.aiYou} · </span>
        <span className="whitespace-pre-wrap">{turn.question}</span>
      </p>
      <div
        className={
          "rounded-md border p-3 " +
          (turn.outcome === "answered" ? "border-zinc-200 bg-white" : "border-amber-200 bg-amber-50")
        }
      >
        <p className="mb-1 font-medium text-zinc-500">
          {text.aiName}
          {turn.outcome === "refused" && ` · ${text.aiRefusedLabel}`}
        </p>
        {turn.outcome === "failed" ? (
          <p className="text-zinc-600">{text.aiFailedTurn}</p>
        ) : (
          <p className="whitespace-pre-wrap leading-6">{turn.reply}</p>
        )}
        {turn.citedPages.length > 0 ? (
          <p className="mt-2 text-xs text-zinc-500">{citedLabel(turn.citedPages, materials, text)}</p>
        ) : (
          // 쪽 없는 답: 제시문만으로 답했을 수도, 자료 밖 지식일 수도 있다. 가르지 못하니 사실만 적는다 (지시형 문구는 쓰지 않는다)
          turn.outcome === "answered" && <p className="mt-2 text-xs text-zinc-500">{text.aiNoPages}</p>
        )}
        {turn.outcome === "refused" && (
          <div className="mt-2 flex flex-col gap-1">
            {turn.reported ? (
              <p className="text-xs text-zinc-600">{text.aiReported}</p>
            ) : (
              <button
                type="button"
                title={text.aiReportHint}
                disabled={locked}
                onClick={onReport}
                className="btn btn-secondary btn-sm self-start"
              >
                {text.aiReport}
              </button>
            )}
            {reportFailed && <p className="text-xs text-red-700">{text.aiReportFailed}</p>}
          </div>
        )}
      </div>
    </li>
  );
}

function AiAskForm(props: {
  question: string;
  setQuestion: (q: string) => void;
  pending: boolean;
  canAsk: boolean;
  onAsk: () => void;
  text: Text;
}) {
  const { question, setQuestion, pending, canAsk, onAsk, text } = props;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (canAsk) onAsk();
      }}
    >
      <textarea
        aria-label={text.aiPanelTitle}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder={text.aiAskPlaceholder}
        maxLength={MAX_QUESTION_CHARS}
        rows={2}
        readOnly={pending}
        className="input w-full"
      />
      <button
        type="submit"
        disabled={!canAsk || !question.trim()}
        className="btn btn-primary self-start"
      >
        {pending ? text.aiAsking : text.aiAskButton}
      </button>
    </form>
  );
}
