"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { MAX_QUESTION_CHARS } from "@/lib/student/ask-core";
import { MAX_ANSWER_CHARS } from "@/lib/student/exam-core";
import { MAX_FOLLOWUP_CHARS } from "@/lib/student/followup-core";
import type { StudentExamView } from "@/lib/student/exam";

import {
  chooseLanguageAction,
  replyTranslationChecksAction,
  reportRefusalAction,
  saveAnswerAction,
  saveFollowupAnswerAction,
  startExamAction,
  submitAction,
  submitFollowupAction,
  type ActionResult,
} from "./actions";
import type { PrepareResponse } from "./followup/route";
import type { TranslationCheckResponse } from "./translation/route";
import type { TermPair } from "@/lib/glossary";
import type { CheckItem } from "@/lib/student/exam";
import { TRANSLATION_MEMO_MAX } from "@/lib/student/translation-check-core";
import type { AskResponse } from "./ask/route";
import { citedLabel } from "./cited";
import { dict, entryText, t, type Lang } from "./i18n";
import { isSessionProblem, useTimedSheet, type SaveState, type SessionProblem, type SubmitState } from "./use-timed-sheet";

const LANGS: Lang[] = ["ko", "en", "zh"];

function SessionBanner({ problem }: { problem: SessionProblem }) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-4 text-red-900">
      <p>{entryText.session[problem]}</p>
      <Link href="/" className="underline">
        {entryText.backToEntry}
      </Link>
    </div>
  );
}

// ---------- 응시 언어 고르기 ----------

export function LanguageChooser() {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<SessionProblem | null>(null);

  function choose(lang: Lang) {
    start(async () => {
      const r = await chooseLanguageAction(lang);
      if (isSessionProblem(r)) setProblem(r.reason);
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-16">
      {LANGS.map((lang) => (
        <div key={lang} className="text-sm text-zinc-700">
          <p className="font-semibold text-zinc-900">{dict[lang].chooseLanguageTitle}</p>
          <p>
            {dict[lang].chooseLanguageBody} {dict[lang].chooseLanguageFixed}
          </p>
        </div>
      ))}
      <div className="grid grid-cols-3 gap-3">
        {LANGS.map((lang) => (
          <button
            key={lang}
            type="button"
            disabled={pending}
            onClick={() => choose(lang)}
            className="rounded-md border border-zinc-300 bg-white px-4 py-3 text-lg font-medium hover:border-zinc-900 disabled:opacity-50"
          >
            {dict[lang].languageNames[lang]}
          </button>
        ))}
      </div>
      {problem && <SessionBanner problem={problem} />}
    </div>
  );
}

// ---------- 안내 확인 → 시작 ----------

export function StartButton({ language }: { language: Lang }) {
  const text = t(language);
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<SessionProblem | null>(null);

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await startExamAction();
            if (isSessionProblem(r)) setProblem(r.reason);
          })
        }
        className="self-start rounded-md bg-zinc-900 px-5 py-3 font-medium text-white hover:bg-zinc-700 disabled:opacity-50"
      >
        {pending ? text.working : text.startButton}
      </button>
      {problem && <SessionBanner problem={problem} />}
    </div>
  );
}

// ---------- 답안 작성 ----------

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

type Text = ReturnType<typeof t>;

function TimerHeader({ text, left }: { text: Text; left: number }) {
  return (
    <header className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-200 bg-white px-6 py-3">
      <span className="font-semibold">{text.appName}</span>
      <span className={`font-mono text-lg tabular-nums ${left <= 300 ? "text-red-700" : ""}`} aria-live="off">
        {text.remaining} {formatTime(left)}
      </span>
    </header>
  );
}

function saveStateLabel(text: Text): Record<SaveState, string> {
  return { saved: text.saved, unsaved: text.unsaved, saving: text.saving, failed: text.saveFailed };
}

/** 제출 버튼 (확인 한 번 더). 응시 화면과 확인 질문 화면이 문구만 바꿔 쓴다. */
function SubmitFooter(props: {
  state: SubmitState;
  setState: (s: SubmitState) => void;
  onSubmit: () => void;
  labels: { button: string; confirm: string; yes: string; no: string };
  text: Text;
}) {
  const { state, setState, onSubmit, labels, text } = props;
  return (
    <div className="flex flex-col gap-3 border-t border-zinc-200 pt-6">
      {state === "confirm" ? (
        <>
          <p className="font-medium">{labels.confirm}</p>
          <div className="flex gap-3">
            <button type="button" autoFocus onClick={onSubmit} className="rounded-md bg-zinc-900 px-5 py-2 font-medium text-white hover:bg-zinc-700">
              {labels.yes}
            </button>
            <button
              type="button"
              onClick={() => setState("idle")}
              className="rounded-md border border-zinc-300 bg-white px-5 py-2 font-medium hover:border-zinc-900"
            >
              {labels.no}
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          disabled={state === "submitting"}
          onClick={() => setState("confirm")}
          className="self-start rounded-md bg-zinc-900 px-5 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-50"
        >
          {state === "submitting" ? text.submitting : labels.button}
        </button>
      )}
      {state === "failed" && (
        <p role="alert" className="text-sm text-red-700">
          {text.submitFailed}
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

export function AnswerSheet({ view }: { view: StudentExamView }) {
  const text = t(view.language);
  const subs = view.questions.flatMap((q) => q.subquestions);
  const { fields, edit, markPasted, save, submit, left, locked, setLocked, problem, setProblem, timeUp, submitState, setSubmitState } = useTimedSheet({
    initial: Object.fromEntries(subs.map((s) => [s.subquestionId, s.latestBody])),
    remainingSeconds: view.remainingSeconds ?? 0,
    save: saveAnswerAction,
    submit: submitAction,
  });
  const stateLabel = saveStateLabel(text);

  return (
    <div className="flex flex-col">
      <TimerHeader text={text} left={left} />

      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8">
        {problem && <SessionBanner problem={problem} />}
        {timeUp && !problem && (
          <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
            {text.timeUp} {text.timeUpSubmitting}
          </p>
        )}

        {view.questions.map((q, qi) => (
          <div key={qi} className="flex flex-col gap-6">
            {view.questions.length > 1 && <h2 className="text-xl font-semibold">{text.question(q.position)}</h2>}
            <section className="rounded-lg border border-zinc-200 bg-white p-5">
              <h3 className="mb-2 text-sm font-semibold text-zinc-500">{text.passage}</h3>
              <p className="leading-7 whitespace-pre-line">{q.passage}</p>
            </section>

            {q.subquestions.map((s) => {
              const f = fields[s.subquestionId];
              const count = [...f.body].length;
              return (
                <section key={s.subquestionId} className="flex flex-col gap-2">
                  <label htmlFor={`answer-${s.subquestionId}`} className="font-semibold">
                    {text.subquestion(s.position)}. <span className="font-normal">{s.prompt}</span>
                  </label>
                  <textarea
                    id={`answer-${s.subquestionId}`}
                    // 서버가 받는 최대 길이. 넘기면 저장이 계속 실패하고 버튼 제출이 막힌다 (분량 제한 경고는 따로 보여 준다).
                    maxLength={MAX_ANSWER_CHARS}
                    value={f.body}
                    readOnly={locked}
                    onChange={(e) => edit(s.subquestionId, e.target.value, false)}
                    onPaste={() => markPasted(s.subquestionId)}
                    onBlur={() => save(s.subquestionId)}
                    rows={10}
                    className="w-full rounded-md border border-zinc-300 bg-white p-3 leading-7 outline-none read-only:bg-zinc-100 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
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
                      materials={view.materials}
                      locked={locked || problem !== null}
                      text={text}
                      onSessionProblem={(p) => {
                        setProblem(p);
                        setLocked(true);
                      }}
                    />
                  )}
                </section>
              );
            })}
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

// ---------- 확인 질문 ----------

/** 확인 질문 준비가 안 됐을 때 다시 부르는 간격. 서버가 못 만든 칸만 다시 만든다. */
const PREPARE_RETRY_MS = 5000;

/** 제출 직후: 확인 질문을 준비한다 (소문항마다 동시에 만든다). 준비되면 서버가 10분을 시작하고 화면을 다시 그린다. */
export function FollowupPreparing({ language }: { language: Lang | null }) {
  const text = t(language);
  const router = useRouter();
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function run() {
      let r: PrepareResponse | null = null;
      try {
        const res = await fetch("/exam/followup", { method: "POST" });
        r = (await res.json()) as PrepareResponse;
      } catch {
        r = null;
      }
      if (stopped) return;
      if (r?.ok && r.ready) {
        router.refresh();
        return;
      }
      if (r && isSessionProblem(r)) {
        setProblem(r.reason);
        return;
      }
      if (r && !r.ok && r.reason === "wrong_stage") {
        router.refresh();
        return;
      }
      // 아직 못 만든 칸이 있다(AI 장애, 공통 질문 없음) 또는 네트워크 실패: 잠시 뒤 다시
      setSlow(true);
      timer = setTimeout(run, PREPARE_RETRY_MS);
    }
    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [router]);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-10">
      {problem ? (
        <SessionBanner problem={problem} />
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
  const { fields, edit, markPasted, save, submit, left, locked, problem, timeUp, submitState, setSubmitState } = useTimedSheet({
    initial: Object.fromEntries(items.map((i) => [i.subquestionId, i.latestBody])),
    remainingSeconds: view.followup?.remainingSeconds ?? 0,
    save: saveFollowupAnswerAction,
    submit: submitFollowupAction,
  });
  const stateLabel = saveStateLabel(text);
  const manyQuestions = new Set(items.map((i) => i.questionPosition)).size > 1;

  return (
    <div className="flex flex-col">
      <TimerHeader text={text} left={left} />

      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{text.followupTitle}</h1>
          <p className="text-sm text-zinc-600">{text.followupIntro}</p>
        </div>
        {problem && <SessionBanner problem={problem} />}
        {timeUp && !problem && (
          <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
            {text.timeUp} {text.timeUpSubmitting}
          </p>
        )}

        {items.map((item) => {
          const f = fields[item.subquestionId];
          return (
            <section key={item.subquestionId} className="flex flex-col gap-3">
              <h2 className="font-semibold">
                {manyQuestions && `${text.question(item.questionPosition)} · `}
                {text.subquestion(item.position)}. <span className="font-normal text-zinc-600">{item.prompt}</span>
              </h2>
              {item.quote !== null && (
                <blockquote className="rounded-md border-l-4 border-zinc-400 bg-zinc-50 p-3 leading-7">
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
                readOnly={locked}
                onChange={(e) => edit(item.subquestionId, e.target.value, false)}
                onPaste={() => markPasted(item.subquestionId)}
                onBlur={() => save(item.subquestionId)}
                rows={6}
                className="w-full rounded-md border border-zinc-300 bg-white p-3 leading-7 outline-none read-only:bg-zinc-100 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
              />
              <span className={`self-end text-sm ${f.state === "failed" ? "text-red-700" : "text-zinc-500"}`} aria-live="polite">
                {stateLabel[f.state]}
              </span>
            </section>
          );
        })}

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

// ---------- 시험 AI ----------

type Turn = StudentExamView["questions"][number]["subquestions"][number]["turns"][number];

function AiPanel(props: {
  subquestionId: number;
  initialTurns: Turn[];
  initialLeft: number;
  materials: StudentExamView["materials"];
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
    let r: AskResponse;
    try {
      const res = await fetch("/exam/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subquestionId, question: q }),
      });
      r = (await res.json()) as AskResponse;
    } catch {
      r = { ok: false, reason: "ai_unavailable" };
    }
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
    switch (r.reason) {
      case "no_questions_left":
        setLeft(0);
        setNotice(text.aiNoneLeft);
        break;
      case "ai_off":
        setNotice(text.aiOff);
        break;
      case "busy":
        setNotice(text.aiBusy);
        break;
      case "turn_limit":
        setNotice(text.aiTurnLimit);
        break;
      case "past_deadline":
      case "wrong_stage":
        setNotice(text.aiPastDeadline);
        break;
      case "invalid_input":
        setNotice(text.aiQuestionInvalid(MAX_QUESTION_CHARS));
        break;
      default:
        setNotice(text.aiUnavailable);
    }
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
            <li key={turn.turnNo} className="flex flex-col gap-1 text-sm">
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
                        onClick={() => report(turn.turnNo)}
                        className="self-start rounded border border-zinc-300 bg-white px-2 py-1 text-xs hover:border-zinc-900 disabled:opacity-50"
                      >
                        {text.aiReport}
                      </button>
                    )}
                    {reportFailed === turn.turnNo && <p className="text-xs text-red-700">{text.aiReportFailed}</p>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {!locked &&
        (left > 0 ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (canAsk) void ask();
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
              className="w-full rounded-md border border-zinc-300 bg-white p-2 text-sm outline-none focus:border-zinc-900"
            />
            <button
              type="submit"
              disabled={!canAsk || !question.trim()}
              className="self-start rounded-md bg-zinc-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50"
            >
              {pending ? text.aiAsking : text.aiAskButton}
            </button>
          </form>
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

/**
 * 번역 확인 (B-7 기본). 열면 서버가 답안·확인 답을 한국어로 옮기고 뜻이 달라졌을 수 있는 문장을 찾는다 (route).
 * 그런 문장이 없으면 서버가 바로 완료로 넘기고 화면을 다시 그린다. 있으면 원문과 역번역을 보여 주고 줄마다 같다/다르다 + 메모를 받는다.
 * 준비가 (한 칸이라도) 실패하면 [다시 시도]를 한 번 보인다. 그래도 실패하면 준비된 줄만 받거나, 없으면 "제출은 완료, 번역 확인은 못 받음"을 알린다.
 * 학생은 한국어 번역문을 보지 않는다. 답안은 고칠 수 없다. 시간 제한은 두지 않았다.
 */
export function TranslationCheck({ language }: { language: Lang | null }) {
  const text = t(language);
  const router = useRouter();
  const [view, setView] = useState<{ items: CheckItem[]; terms: TermPair[]; missed: boolean } | null>(null);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [slow, setSlow] = useState(false);
  /** 처음 준비가 실패해 [다시 시도]를 기다린다. */
  const [failed, setFailed] = useState(false);
  /** 재시도도 실패해 번역 확인 없이 완료됐다. */
  const [missed, setMissed] = useState(false);
  const [retry, setRetry] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function run() {
      let r: TranslationCheckResponse | null = null;
      try {
        const res = await fetch("/exam/translation", { method: "POST", body: JSON.stringify({ retry }) });
        r = (await res.json()) as TranslationCheckResponse;
      } catch {
        r = null;
      }
      if (stopped) return;
      if (r?.ok && r.done) {
        if (r.missed) setMissed(true);
        else router.refresh();
        return;
      }
      if (r?.ok && "failed" in r) {
        setSlow(false);
        setFailed(true);
        return;
      }
      if (r?.ok) {
        setView({ items: r.items, terms: r.terms, missed: r.missed === true });
        return;
      }
      if (r && isSessionProblem(r)) {
        setProblem(r.reason);
        return;
      }
      if (r && r.reason === "wrong_stage") {
        router.refresh();
        return;
      }
      setSlow(true);
      timer = setTimeout(run, PREPARE_RETRY_MS);
    }
    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [router, retry]);

  if (problem) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-10">
        <SessionBanner problem={problem} />
      </div>
    );
  }
  if (missed) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-10">
        <p role="status">{text.tcMissed}</p>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-10">
        <p role="status">{text.tcPrepareFailed}</p>
        <button
          type="button"
          className="self-start rounded-md bg-zinc-900 px-5 py-2 font-medium text-white hover:bg-zinc-700"
          onClick={() => {
            setFailed(false);
            setRetry(true);
          }}
        >
          {text.retry}
        </button>
      </div>
    );
  }
  if (view === null) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-10">
        <p aria-live="polite">{text.tcPreparing}</p>
        {slow && <p className="text-sm text-zinc-600">{text.tcPreparingSlow}</p>}
      </div>
    );
  }
  return <TranslationCheckForm items={view.items} terms={view.terms} missed={view.missed} language={language} />;
}

function TranslationCheckForm({ items, terms, missed, language }: { items: CheckItem[]; terms: TermPair[]; missed: boolean; language: Lang | null }) {
  const text = t(language);
  const [agrees, setAgrees] = useState<Record<number, boolean>>({});
  const [memos, setMemos] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (items.some((i) => agrees[i.sentenceId] === undefined)) {
      setError(text.tcChooseAll);
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await replyTranslationChecksAction(items.map((i) => ({ sentenceId: i.sentenceId, agrees: agrees[i.sentenceId], memo: memos[i.sentenceId] ?? "" })));
      if (r.ok) return;
      if (isSessionProblem(r)) setProblem(r.reason);
      else setError(text.tcFailed);
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10">
      <h1 className="text-2xl font-semibold">{text.tcTitle}</h1>
      <p className="text-zinc-700">{text.tcIntro}</p>
      {missed && <p className="text-sm text-amber-800">{text.tcMissedPart}</p>}
      {terms.length > 0 && (
        <section className="flex flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-5 text-sm">
          <h2 className="font-medium">{text.tcTermsTitle}</h2>
          <p className="text-zinc-600">{text.tcTermsNote}</p>
          <table className="w-full text-left">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="py-1 pr-4 font-medium">{text.tcTermsSource}</th>
                <th className="py-1 font-medium">{text.tcTermsKo}</th>
              </tr>
            </thead>
            <tbody>
              {terms.map((t) => (
                <tr key={`${t.source}\u0000${t.ko}`} className="border-t border-zinc-100">
                  <td className="py-1 pr-4">{t.source}</td>
                  <td className="py-1" lang="ko">
                    {t.ko}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {problem && <SessionBanner problem={problem} />}
      <ol className="flex flex-col gap-4">
        {items.map((item) => {
          const name = `tc-${item.sentenceId}`;
          const memo = memos[item.sentenceId] ?? "";
          return (
            <li key={item.sentenceId} className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5">
              {item.isFollowup && <span className="w-fit rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600">{text.tcFollowupTag}</span>}
              <div>
                <p className="text-sm font-medium text-zinc-500">{text.tcOriginal}</p>
                <p className="whitespace-pre-wrap">{item.original}</p>
              </div>
              <div>
                <p className="text-sm font-medium text-zinc-500">{text.tcBack}</p>
                <p className="whitespace-pre-wrap">{item.backTranslation}</p>
              </div>
              <div className="flex flex-wrap gap-4">
                {[true, false].map((v) => (
                  <label key={String(v)} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={name}
                      checked={agrees[item.sentenceId] === v}
                      disabled={pending}
                      onChange={() => setAgrees((a) => ({ ...a, [item.sentenceId]: v }))}
                    />
                    {v ? text.tcAgree : text.tcDisagree}
                  </label>
                ))}
              </div>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-zinc-600">{text.tcMemo(TRANSLATION_MEMO_MAX)}</span>
                <textarea
                  className="rounded-md border border-zinc-300 p-2"
                  rows={2}
                  value={memo}
                  disabled={pending}
                  onChange={(e) => setMemos((m) => ({ ...m, [item.sentenceId]: [...e.target.value].slice(0, TRANSLATION_MEMO_MAX).join("") }))}
                />
                <span className="self-end text-xs text-zinc-500">
                  {[...memo].length}/{TRANSLATION_MEMO_MAX}
                </span>
              </label>
            </li>
          );
        })}
      </ol>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <button type="button" onClick={submit} disabled={pending} className="self-start rounded-md bg-zinc-900 px-5 py-2 text-white disabled:opacity-50">
        {pending ? text.working : text.tcSubmit}
      </button>
    </div>
  );
}
