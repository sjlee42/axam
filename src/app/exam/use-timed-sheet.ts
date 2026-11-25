// 시간이 정해진 글쓰기 화면의 공통 동작: 자동 저장, 서버 시각 기준 타이머, 시간 끝 제출, 버튼 제출.
// 응시 화면(답안)과 확인 질문 화면(확인 답)이 같이 쓴다. 따로 가지면 한쪽만 고쳐진다 (마지막 저장·제출 순서가 가장 까다롭다).
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import type { ActionResult } from "./actions";
import { entryText } from "./i18n";

/** 마지막으로 친 뒤 이만큼 멈추면 저장한다. 칸을 떠날 때도 저장한다. */
const AUTOSAVE_DELAY_MS = 2000;
const RETRY_DELAY_MS = 5000;
/** 시간 끝 제출이 서버 시각보다 조금 일렀거나 실패했으면 이만큼 뒤 다시 보낸다. */
const TIMEUP_RETRY_MS = 2000;

export type SessionProblem = keyof typeof entryText.session;
export const isSessionProblem = (r: { ok: boolean; reason?: string }): r is { ok: false; reason: SessionProblem } =>
  !r.ok && r.reason !== undefined && r.reason in entryText.session;

/** closed: 이미 낸 소문항이라 서버가 받지 않았다 (다시 보내도 안 되므로 다시 시도하지 않는다). */
export type SaveState = "saved" | "unsaved" | "saving" | "failed" | "closed";
export type Field = { body: string; pasted: boolean; state: SaveState };
export type SubmitState = "idle" | "confirm" | "submitting" | "failed" | "saveFailed";

export function useTimedSheet(opts: {
  /** 칸 번호(소문항) → 이어서 보여 줄 글. */
  initial: Record<number, string>;
  /** 서버가 센 남은 초. */
  remainingSeconds: number;
  save: (input: { subquestionId: number; body: string; pasted: boolean }) => Promise<ActionResult>;
  submit: (kind: "button" | "timeup") => Promise<ActionResult>;
}) {
  const router = useRouter();
  const saveAction = useRef(opts.save);
  const submitAction = useRef(opts.submit);
  useEffect(() => {
    saveAction.current = opts.save;
    submitAction.current = opts.submit;
  });

  const [fields, setFields] = useState<Record<number, Field>>(() =>
    Object.fromEntries(Object.entries(opts.initial).map(([id, body]) => [id, { body, pasted: false, state: "saved" }])),
  );
  const fieldsRef = useRef(fields);
  useEffect(() => {
    fieldsRef.current = fields;
  }, [fields]);

  const [left, setLeft] = useState(opts.remainingSeconds);
  const [locked, setLocked] = useState(opts.remainingSeconds <= 0);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [timeUp, setTimeUp] = useState(opts.remainingSeconds <= 0);
  const [submitState, setSubmitState] = useState<SubmitState>("idle");
  /** 마지막으로 서버에 저장된 시각 (이 화면에서). 맨 위 바의 '저장됨 14:02'가 쓴다. */
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  // 시간 끝 다시 보내기. 시간 끝 잠금이 풀리면(아래) 걸어 둔 다시 보내기를 지운다.
  // 콜백은 timeUpRef로 아직 시간 끝 상태인지 보고, 풀렸으면 아무것도 하지 않는다 (풀린 뒤 다시 잠그지 않게).
  const submitRetry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const submitTimeUp = useRef<() => void>(() => {});
  const timeUpRef = useRef(timeUp);
  useEffect(() => {
    timeUpRef.current = timeUp;
    if (!timeUp) clearTimeout(submitRetry.current);
  }, [timeUp]);

  // 서버가 남은 시간을 새로 보냈는데(화면 다시 받기) 시간이 남아 있으면 시간 끝 잠금을 푼다: 시간 연장을 받았거나,
  // 브라우저 타이머가 서버 시각보다 조금 일찍 0이 된 경우. 세션 문제로 잠근 것은 풀지 않는다.
  const [seenRemaining, setSeenRemaining] = useState(opts.remainingSeconds);
  if (opts.remainingSeconds !== seenRemaining) {
    setSeenRemaining(opts.remainingSeconds);
    if (opts.remainingSeconds > 0 && timeUp && problem === null) {
      setLeft(opts.remainingSeconds);
      setTimeUp(false);
      setLocked(false);
      setSubmitState("idle");
    }
  }

  // 남은 시간: 서버가 센 초에서 브라우저 시계로 줄여 간다 (브라우저 시각 자체는 믿지 않는다).
  useEffect(() => {
    const endAt = performance.now() + opts.remainingSeconds * 1000;
    const id = setInterval(() => {
      const s = Math.max(0, Math.ceil((endAt - performance.now()) / 1000));
      setLeft(s);
      if (s === 0) {
        setLocked(true);
        setTimeUp(true);
      }
    }, 500);
    return () => clearInterval(id);
  }, [opts.remainingSeconds]);

  // 저장은 한 번에 하나씩 (서버 액션도 차례로 간다).
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const retry = useRef<(id: number) => void>(() => {});
  /** 마지막 저장이 실패한 칸. 화면 상태(setFields)는 다음 그리기 뒤에야 보이므로 제출 판단은 이것으로 한다. */
  const saveFailed = useRef(new Set<number>());
  /** 칸마다 서버에 저장된 마지막 글. 같은 글을 또 보내지 않는다 (붙여넣기 표시가 붙은 같은 줄이 두 번 쌓이지 않게). */
  const lastSaved = useRef<Record<number, string>>({ ...opts.initial });

  const save = useCallback(
    (id: number) => {
      clearTimeout(timers.current[id]);
      chain.current = chain.current.then(async () => {
        const f = fieldsRef.current[id];
        if (!f || f.state === "saved" || f.state === "closed") return;
        if (f.body === lastSaved.current[id]) {
          // 이미 저장된 글 (시간 끝에 잠금과 제출이 같은 칸을 두 번 줄 세운 경우 등)
          saveFailed.current.delete(id);
          setFields((prev) => (prev[id].body === f.body ? { ...prev, [id]: { ...prev[id], pasted: false, state: "saved" } } : prev));
          return;
        }
        const sent = { body: f.body, pasted: f.pasted };
        setFields((prev) => ({ ...prev, [id]: { ...prev[id], state: "saving" } }));
        let r: ActionResult;
        try {
          r = await saveAction.current({ subquestionId: id, body: sent.body, pasted: sent.pasted });
        } catch {
          saveFailed.current.add(id);
          setFields((prev) => ({ ...prev, [id]: { ...prev[id], state: "failed" } }));
          timers.current[id] = setTimeout(() => retry.current(id), RETRY_DELAY_MS);
          return;
        }
        if (r.ok) {
          lastSaved.current[id] = sent.body;
          saveFailed.current.delete(id);
          setLastSavedAt(new Date());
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
        if (r.reason === "subquestion_closed") {
          // 순서대로 풀기에서 이미 낸 칸(다른 탭)이거나 아직 안 열린 칸. 다시 보내도 받지 않으므로 다시 시도하지 않고
          // "이미 낸 소문항이라 저장하지 않았습니다"로 두고 화면을 다시 받는다. 실패로 세지 않는다 (제출을 막지 않는다).
          saveFailed.current.delete(id);
          setFields((prev) => ({ ...prev, [id]: { ...prev[id], state: "closed" } }));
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

  // 시간이 끝나는 순간 저장 전 글을 마지막으로 보낸다 (서버는 마감 + 15초까지 상태를 바꾸지 않고, DB도 그때까지 받는다).
  useEffect(() => {
    if (!locked) return;
    for (const [id, f] of Object.entries(fieldsRef.current)) if (f.state !== "saved" && f.state !== "closed") save(Number(id));
  }, [locked, save]);

  // 제출: 저장 전 글을 먼저 보내고(같은 줄에 차례로), 그 뒤에 제출한다. 성공하면 서버가 화면을 다시 그린다.
  function submit(kind: "button" | "timeup") {
    clearTimeout(submitRetry.current);
    setLocked(true);
    setSubmitState("submitting");
    for (const [id, f] of Object.entries(fieldsRef.current)) if (f.state !== "saved" && f.state !== "closed") save(Number(id));
    chain.current = chain.current.then(async () => {
      // 버튼 제출인데 저장하지 못한 칸이 있으면 멈춘다. 제출하면 DB가 줄을 더 받지 않아 그 글이 사라진다.
      // 시간 끝 제출은 멈추지 않는다 (마감은 지켜야 한다). 서버가 마감 + 15초까지는 in_grace로 미루므로,
      // 그동안 다시 보낼 때마다 실패한 저장도 다시 보낸다.
      if (kind === "button" && saveFailed.current.size > 0) {
        setSubmitState("saveFailed");
        setLocked(false);
        return;
      }
      let r: ActionResult | null = null;
      try {
        r = await submitAction.current(kind);
      } catch {
        r = null;
      }
      if (r?.ok) return;
      if (r && isSessionProblem(r)) {
        setProblem(r.reason);
        return;
      }
      if (kind === "timeup") {
        if (r && !r.ok && r.reason === "wrong_stage") {
          // 서버 시각으로 아직 마감 전: 시간 연장을 받았을 수 있다. 남은 시간을 다시 받는다 (시간이 남았으면 위에서 잠금을 푼다).
          // 풀리면 새 타이머가 다시 0이 될 때 제출한다. 아래 다시 보내기는 다시 받기가 실패했거나 남은 시간이 0으로 왔을 때만 돈다.
          router.refresh();
        }
        // 여유 15초 안(in_grace)이거나 네트워크 실패: 잠시 뒤 다시 보낸다 (그사이 잠금이 풀렸으면 보내지 않는다).
        submitRetry.current = setTimeout(() => {
          if (timeUpRef.current) submitTimeUp.current();
        }, TIMEUP_RETRY_MS);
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

  // 저장 전인 칸이 있는데 창을 닫거나 새로 고치려 하면 브라우저가 한 번 묻는다 (교수 설정 화면과 같은 방식).
  // 앱 안 링크 이동(Next.js Link)은 이 이벤트가 나지 않아 막지 못한다. 세션 문제로 잠긴 뒤에는 묻지 않는다.
  const hasUnsaved = Object.values(fields).some((f) => f.state !== "saved" && f.state !== "closed");
  useEffect(() => {
    if (!hasUnsaved || problem !== null) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved, problem]);

  /**
   * 한 칸의 저장 전 글을 먼저 보낸 뒤(같은 줄에 차례로) run을 부른다. [이 소문항 내기]가 쓴다: 잠그고 나면 DB가 그 칸의 줄을 받지 않는다.
   * 그 칸의 저장이 실패했으면 run을 부르지 않고 false.
   */
  function flushThen(id: number, run: () => Promise<void>): Promise<boolean> {
    save(id);
    return new Promise((resolve) => {
      chain.current = chain.current.then(async () => {
        if (saveFailed.current.has(id)) return resolve(false);
        try {
          await run();
        } finally {
          resolve(true);
        }
      });
    });
  }

  function edit(id: number, body: string, pasted: boolean) {
    setFields((prev) => ({ ...prev, [id]: { body, pasted: prev[id].pasted || pasted, state: "unsaved" } }));
    clearTimeout(timers.current[id]);
    timers.current[id] = setTimeout(() => save(id), AUTOSAVE_DELAY_MS);
  }

  function markPasted(id: number) {
    setFields((prev) => ({ ...prev, [id]: { ...prev[id], pasted: true } }));
  }

  return {
    fields,
    edit,
    markPasted,
    save,
    flushThen,
    submit,
    left,
    locked,
    setLocked,
    problem,
    setProblem,
    timeUp,
    submitState,
    setSubmitState,
    lastSavedAt,
  };
}
