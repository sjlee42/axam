"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import type { StudentExamView } from "@/lib/student/exam";

import { chooseLanguageAction, saveAnswerAction, startExamAction, submitAction, type ActionResult } from "./actions";
import { dict, entryText, t, type Lang } from "./i18n";

const LANGS: Lang[] = ["ko", "en", "zh"];
/** 마지막으로 친 뒤 이만큼 멈추면 저장한다. 칸을 떠날 때도 저장한다. */
const AUTOSAVE_DELAY_MS = 2000;
const RETRY_DELAY_MS = 5000;
/** 시간 끝 제출이 서버 시각보다 조금 일렀거나 실패했으면 이만큼 뒤 다시 보낸다. */
const TIMEUP_RETRY_MS = 2000;

type SessionProblem = keyof typeof entryText.session;
const isSessionProblem = (r: ActionResult): r is { ok: false; reason: SessionProblem } =>
  !r.ok && r.reason in entryText.session;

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

type SaveState = "saved" | "unsaved" | "saving" | "failed";
type Field = { body: string; pasted: boolean; state: SaveState };

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function AnswerSheet({ view }: { view: StudentExamView }) {
  const text = t(view.language);
  const router = useRouter();
  const subs = view.questions.flatMap((q) => q.subquestions);

  const [fields, setFields] = useState<Record<number, Field>>(() =>
    Object.fromEntries(subs.map((s) => [s.subquestionId, { body: s.latestBody, pasted: false, state: "saved" }])),
  );
  const fieldsRef = useRef(fields);
  useEffect(() => {
    fieldsRef.current = fields;
  }, [fields]);

  const [left, setLeft] = useState(view.remainingSeconds ?? 0);
  const [locked, setLocked] = useState((view.remainingSeconds ?? 0) <= 0);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [timeUp, setTimeUp] = useState((view.remainingSeconds ?? 0) <= 0);
  const [submitState, setSubmitState] = useState<"idle" | "confirm" | "submitting" | "failed" | "saveFailed">("idle");

  // 남은 시간: 서버가 센 초에서 브라우저 시계로 줄여 간다 (브라우저 시각 자체는 믿지 않는다).
  useEffect(() => {
    const endAt = performance.now() + (view.remainingSeconds ?? 0) * 1000;
    const id = setInterval(() => {
      const s = Math.max(0, Math.ceil((endAt - performance.now()) / 1000));
      setLeft(s);
      if (s === 0) {
        setLocked(true);
        setTimeUp(true);
      }
    }, 500);
    return () => clearInterval(id);
  }, [view.remainingSeconds]);

  // 저장은 한 번에 하나씩 (서버 액션도 차례로 간다).
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const retry = useRef<(id: number) => void>(() => {});
  /** 마지막 저장이 실패한 칸. 화면 상태(setFields)는 다음 그리기 뒤에야 보이므로 제출 판단은 이것으로 한다. */
  const saveFailed = useRef(new Set<number>());

  const save = useCallback(
    (id: number) => {
      clearTimeout(timers.current[id]);
      chain.current = chain.current.then(async () => {
        const f = fieldsRef.current[id];
        if (!f || f.state === "saved") return;
        const sent = { body: f.body, pasted: f.pasted };
        setFields((prev) => ({ ...prev, [id]: { ...prev[id], state: "saving" } }));
        let r: ActionResult;
        try {
          r = await saveAnswerAction({ subquestionId: id, body: sent.body, pasted: sent.pasted });
        } catch {
          saveFailed.current.add(id);
          setFields((prev) => ({ ...prev, [id]: { ...prev[id], state: "failed" } }));
          timers.current[id] = setTimeout(() => retry.current(id), RETRY_DELAY_MS);
          return;
        }
        if (r.ok) {
          saveFailed.current.delete(id);
          setFields((prev) => {
            const cur = prev[id];
            const changed = cur.body !== sent.body;
            // 저장하는 동안 더 쳤으면 그 글은 아직 저장 전이다.
            return { ...prev, [id]: { body: cur.body, pasted: changed ? cur.pasted : false, state: changed ? "unsaved" : "saved" } };
          });
          return;
        }
        if (isSessionProblem(r)) {
          setProblem(r.reason);
          setLocked(true);
          return;
        }
        if (r.reason === "past_deadline" || r.reason === "wrong_stage") {
          setLocked(true);
          router.refresh();
          return;
        }
        saveFailed.current.add(id);
        setFields((prev) => ({ ...prev, [id]: { ...prev[id], state: "failed" } }));
      });
    },
    [router],
  );
  useEffect(() => {
    retry.current = save;
  }, [save]);

  // 시간이 끝나는 순간 저장 전 글을 마지막으로 보낸다 (DB가 15초 여유 안에서 받는다).
  useEffect(() => {
    if (!locked) return;
    for (const [id, f] of Object.entries(fieldsRef.current)) if (f.state !== "saved") save(Number(id));
  }, [locked, save]);

  // 제출: 저장 전 글을 먼저 보내고(같은 줄에 차례로), 그 뒤에 제출한다. 성공하면 서버가 화면을 다시 그린다.
  const submitRetry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const submitTimeUp = useRef<() => void>(() => {});
  function submit(kind: "button" | "timeup") {
    clearTimeout(submitRetry.current);
    setLocked(true);
    setSubmitState("submitting");
    for (const [id, f] of Object.entries(fieldsRef.current)) if (f.state !== "saved") save(Number(id));
    chain.current = chain.current.then(async () => {
      // 버튼 제출인데 저장하지 못한 칸이 있으면 멈춘다. 제출하면 DB가 답안 줄을 더 받지 않아 그 글이 사라진다.
      // 시간 끝 제출은 멈추지 않는다 (마감은 지켜야 하고, 마지막 저장은 DB가 15초 여유 안에서 받는다).
      if (kind === "button" && saveFailed.current.size > 0) {
        setSubmitState("saveFailed");
        setLocked(false);
        return;
      }
      let r: ActionResult | null = null;
      try {
        r = await submitAction(kind);
      } catch {
        r = null;
      }
      if (r?.ok) return;
      if (r && isSessionProblem(r)) {
        setProblem(r.reason);
        return;
      }
      if (kind === "timeup") {
        // 서버 시각으로 아직 마감 전이었거나 네트워크 실패: 잠시 뒤 다시 보낸다.
        submitRetry.current = setTimeout(() => submitTimeUp.current(), TIMEUP_RETRY_MS);
        return;
      }
      setSubmitState("failed");
      setLocked(false);
    });
  }
  useEffect(() => {
    submitTimeUp.current = () => submit("timeup");
  });

  useEffect(() => {
    if (timeUp) submitTimeUp.current();
  }, [timeUp]);

  useEffect(() => {
    const pending = timers.current;
    return () => Object.values(pending).forEach(clearTimeout);
  }, []);

  function edit(id: number, body: string, pasted: boolean) {
    setFields((prev) => ({ ...prev, [id]: { body, pasted: prev[id].pasted || pasted, state: "unsaved" } }));
    clearTimeout(timers.current[id]);
    timers.current[id] = setTimeout(() => save(id), AUTOSAVE_DELAY_MS);
  }

  const stateLabel: Record<SaveState, string> = {
    saved: text.saved,
    unsaved: text.unsaved,
    saving: text.saving,
    failed: text.saveFailed,
  };

  return (
    <div className="flex flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-200 bg-white px-6 py-3">
        <span className="font-semibold">{text.appName}</span>
        <span className={`font-mono text-lg tabular-nums ${left <= 300 ? "text-red-700" : ""}`} aria-live="off">
          {text.remaining} {formatTime(left)}
        </span>
      </header>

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
                    value={f.body}
                    readOnly={locked}
                    onChange={(e) => edit(s.subquestionId, e.target.value, false)}
                    onPaste={() => setFields((prev) => ({ ...prev, [s.subquestionId]: { ...prev[s.subquestionId], pasted: true } }))}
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
                  {s.aiScope.enabled && <p className="text-sm text-zinc-500">{text.aiComing}</p>}
                </section>
              );
            })}
          </div>
        ))}

        {!timeUp && !problem && (
          <div className="flex flex-col gap-3 border-t border-zinc-200 pt-6">
            {submitState === "confirm" ? (
              <>
                <p className="font-medium">{text.submitConfirm}</p>
                <div className="flex gap-3">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => submit("button")}
                    className="rounded-md bg-zinc-900 px-5 py-2 font-medium text-white hover:bg-zinc-700"
                  >
                    {text.submitYes}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubmitState("idle")}
                    className="rounded-md border border-zinc-300 bg-white px-5 py-2 font-medium hover:border-zinc-900"
                  >
                    {text.submitNo}
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                disabled={submitState === "submitting"}
                onClick={() => setSubmitState("confirm")}
                className="self-start rounded-md bg-zinc-900 px-5 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-50"
              >
                {submitState === "submitting" ? text.submitting : text.submitButton}
              </button>
            )}
            {submitState === "failed" && (
              <p role="alert" className="text-sm text-red-700">
                {text.submitFailed}
              </p>
            )}
            {submitState === "saveFailed" && (
              <p role="alert" className="text-sm text-red-700">
                {text.submitSaveFailed}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
