"use client";

// 시험 AI (소문항마다). 질문은 route(/exam/ask)로, 거절 신고는 서버 액션으로 보낸다.
import { useRef, useState } from "react";

import { MAX_QUESTION_CHARS } from "@/lib/student/ask-core";
import type { AskResult, StudentExamView } from "@/lib/student/exam";

import { reportRefusalAction, type ActionResult } from "../actions";
import type { AskResponse } from "../ask/route";
import { exampleQuestions } from "../ai-examples";
import { citedLabel } from "../cited";
import { postJson } from "../post-json";
import type { Forbidden } from "../student-route";
import { isSessionProblem, type SessionProblem } from "../use-timed-sheet";
import type { Text } from "./common";

type Sub = StudentExamView["questions"][number]["subquestions"][number];
type Turn = Sub["turns"][number];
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

/** 이만큼 넘게 기다리다 실패하면 '30초가 넘도록 답이 오지 않았습니다'로 알린다 (서버의 시험 AI 시간 제한과 맞춘 값이 아니라 학생 안내용). */
const SLOW_MS = 30_000;
export function AiPanel(props: {
  subquestionId: number;
  initialTurns: Turn[];
  initialLeft: number;
  /** 이 소문항의 질문 횟수. '남은 질문 n / 이것'. */
  limit: number;
  scope: Sub["aiScope"];
  materials: Materials;
  locked: boolean;
  text: Text;
  onSessionProblem: (p: SessionProblem) => void;
}) {
  const { subquestionId, limit, scope, materials, locked, text, onSessionProblem } = props;
  const [turns, setTurns] = useState(props.initialTurns);
  const [left, setLeft] = useState(props.initialLeft);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; slow: boolean } | null>(null);
  const [reportFailed, setReportFailed] = useState<number | null>(null);

  async function ask() {
    const q = question.trim();
    if (!q || q.length > MAX_QUESTION_CHARS) {
      setNotice({ text: text.aiQuestionInvalid(MAX_QUESTION_CHARS), slow: false });
      return;
    }
    setPending(true);
    setNotice(null);
    const startedAt = performance.now();
    const unavailable: AskResponse = { ok: false, reason: "ai_unavailable" };
    const r =
      (await postJson<AskResponse>("/exam/ask", {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subquestionId, question: q }),
      })) ?? unavailable;
    setPending(false);
    const slow = performance.now() - startedAt > SLOW_MS;
    if (r.ok) {
      setTurns((prev) => [...prev, r.turn]);
      setLeft(r.aiQuestionsLeft);
      setQuestion("");
      if (r.turn.outcome === "failed") setNotice(slow ? { text: text.aiSlowFailed, slow } : { text: text.aiUnavailable, slow });
      return;
    }
    if (isSessionProblem(r)) {
      onSessionProblem(r.reason);
      return;
    }
    if (r.reason === "no_questions_left") setLeft(0);
    if (slow && r.reason === "ai_unavailable") setNotice({ text: text.aiSlowFailed, slow });
    else setNotice({ text: askFailureNotice(r.reason, text), slow: false });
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
  // 거절된 답 아래 '물을 수 있는 것'은 규칙표 문구(한국어)라서, 범위 안내 번역을 보는 외국어 응시에서는 넣지 않는다.
  const canAskLine = scope.translatedGuide === null && scope.allowed.length > 0 ? text.aiCanAsk(scope.allowed.join(" · ")) : null;

  return (
    <div className="flex flex-col gap-3 rounded-md border border-zinc-200 bg-zinc-50 p-4">
      <div className="flex items-baseline justify-between">
        <h4 className="text-sm font-semibold">{text.aiPanelTitle}</h4>
        <span className={`text-sm font-medium tabular-nums ${left <= 2 ? "text-amber-700" : "text-zinc-700"}`}>{text.aiLeft(left, limit)}</span>
      </div>

      {turns.length > 0 && (
        <ol className="flex flex-col gap-4">
          {turns.map((turn) => (
            <AiTurnItem
              key={turn.turnNo}
              turn={turn}
              materials={materials}
              locked={locked}
              reportFailed={reportFailed === turn.turnNo}
              onReport={() => report(turn.turnNo)}
              canAskLine={canAskLine}
              text={text}
            />
          ))}
        </ol>
      )}

      {!locked &&
        (left > 0 ? (
          <AiAskForm
            question={question}
            setQuestion={setQuestion}
            examples={exampleQuestions(scope.allowed, materials.length > 0, text)}
            pending={pending}
            canAsk={canAsk}
            onAsk={() => void ask()}
            text={text}
          />
        ) : (
          <p className="text-sm text-zinc-600">{text.aiNoneLeft}</p>
        ))}
      {pending && (
        <p role="status" className="flex items-center gap-2 text-sm text-zinc-600">
          <span className="size-4 shrink-0 rounded-full border-2 border-zinc-300 border-t-brand-600 motion-safe:animate-spin" aria-hidden />
          {text.aiWaiting}
        </p>
      )}
      {notice &&
        (notice.slow ? (
          <p role="status" className="notice notice-warn">
            {notice.text}
          </p>
        ) : (
          <p role="status" className="text-sm text-amber-800">
            {notice.text}
          </p>
        ))}
    </div>
  );
}

/** 대화 한 번: 학생 질문, AI 답(또는 거절·실패), 인용 위치, 거절이면 물을 수 있는 것과 [신고]. 이름표는 본문 위 한 줄. */
function AiTurnItem(props: {
  turn: Turn;
  materials: Materials;
  locked: boolean;
  reportFailed: boolean;
  onReport: () => void;
  canAskLine: string | null;
  text: Text;
}) {
  const { turn, materials, locked, reportFailed, onReport, canAskLine, text } = props;
  return (
    <li className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <p className="text-xs font-semibold text-zinc-600">{text.aiYou}</p>
        <p className="whitespace-pre-wrap text-sm">{turn.question}</p>
      </div>
      <div
        className={
          "flex flex-col gap-1 rounded-md border p-3 " +
          (turn.outcome === "refused" ? "border-amber-200 bg-amber-50" : "border-zinc-200 bg-white")
        }
      >
        <p className="flex items-center gap-2 text-xs font-semibold text-zinc-600">
          {text.aiName}
          {turn.outcome === "refused" && <span className="badge border-amber-200 bg-amber-50 text-amber-800">{text.aiRefusedLabel}</span>}
          {turn.outcome === "failed" && <span className="badge border-red-200 bg-red-50 text-red-700">{text.aiFailedLabel}</span>}
        </p>
        {turn.outcome === "failed" ? (
          <p className="text-sm text-zinc-700">{text.aiFailedTurn}</p>
        ) : turn.outcome === "refused" ? (
          <p className="whitespace-pre-wrap text-sm text-amber-900">{turn.reply}</p>
        ) : (
          <p className="whitespace-pre-wrap text-[0.9375rem] leading-7">{turn.reply}</p>
        )}
        {turn.citedPages.length > 0 ? (
          <p className="mt-1 text-xs text-zinc-600">{citedLabel(turn.citedPages, materials, text)}</p>
        ) : (
          // 쪽 없는 답: 제시문만으로 답했을 수도, 자료 밖 지식일 수도 있다. 가르지 못하니 사실만 적는다 (지시형 문구는 쓰지 않는다)
          turn.outcome === "answered" && <p className="mt-1 text-xs text-zinc-600">{text.aiNoPages}</p>
        )}
        {turn.outcome === "refused" && (
          <div className="mt-1 flex flex-col gap-2">
            {canAskLine && <p className="text-sm text-zinc-700">{canAskLine}</p>}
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

/**
 * 질문 입력. 아래 줄 왼쪽에 예시 질문(누르면 입력칸을 채우고 빈자리 ○○를 골라 둔다, 보내지는 않는다), 오른쪽에 [묻기].
 * 답을 기다리는 동안 [묻기]와 예시를 잠근다.
 */
function AiAskForm(props: {
  question: string;
  setQuestion: (q: string) => void;
  examples: string[];
  pending: boolean;
  canAsk: boolean;
  onAsk: () => void;
  text: Text;
}) {
  const { question, setQuestion, examples, pending, canAsk, onAsk, text } = props;
  const input = useRef<HTMLTextAreaElement>(null);

  function fillExample(example: string) {
    setQuestion(example);
    // 채운 글이 그려진 뒤에 커서를 옮긴다
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      const at = example.indexOf(text.aiExampleTerm);
      if (at >= 0) el.setSelectionRange(at, at + text.aiExampleTerm.length);
    });
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (canAsk) onAsk();
      }}
    >
      <textarea
        ref={input}
        aria-label={text.aiPanelTitle}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder={text.aiAskPlaceholder}
        maxLength={MAX_QUESTION_CHARS}
        rows={2}
        readOnly={pending}
        className="input w-full"
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        {examples.length > 0 ? (
          <div role="group" aria-label={text.aiExamplesLabel} className="flex flex-wrap gap-2">
            {examples.map((ex) => (
              <button key={ex} type="button" disabled={pending} onClick={() => fillExample(ex)} className="btn btn-secondary btn-sm">
                {ex}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <button type="submit" disabled={!canAsk || !question.trim()} className="btn btn-secondary">
          {pending ? text.aiAsking : text.aiAskButton}
        </button>
      </div>
    </form>
  );
}
