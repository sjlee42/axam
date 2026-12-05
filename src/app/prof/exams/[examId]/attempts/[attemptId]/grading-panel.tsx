"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";

import { parsePointsText, parseScoreInput, scoreChanged, scoreNextPath, type ScoreItemFailure, type ScoreNext } from "@/lib/professor/grading-core";
import type { SheetScore } from "@/lib/professor/sheet-core";

import { saveScoresAction, type ScoresActionResult } from "../../../../actions";
import { profText } from "../../../../text";
import { unsavedScores, useGradingSession } from "./score-form";
import { useSheetWorkspace } from "./sheet-workspace";

/** 점수 칸 한 줄 = 소문항 하나. answerId가 null이면 답안 칸이 없는 소문항 (점수를 넣지 않고, 빈 칸 검사에서도 뺀다). */
export type PanelRow = {
  subquestionId: number;
  label: string;
  maxPoints: number;
  answerId: number | null;
  current: SheetScore | null;
  history: SheetScore[];
};

type AnsweredRow = PanelRow & { answerId: number };
/** 고친 값. base는 고칠 때의 지금 점수 줄 번호: 서버의 지금 점수가 바뀌면(저장·다른 창) 이 고침은 버리고 서버 값을 보인다. */
type Draft = { points: string; memo: string; base: number | null };

const time = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

const serverValue = (r: PanelRow) => ({ points: r.current ? String(r.current.points) : "", memo: r.current?.memo ?? "" });

/**
 * 답안지 오른쪽 "점수" 칸: 소문항마다 점수 한 줄 (메모는 펼쳐서). 넓은 화면에서는 붙어 있고, 좁으면 소문항들 위에 놓인다(page.tsx).
 * - [저장]은 바뀐 칸만 한 번에 보낸다 (Enter도 [저장]). 이 화면에 머문다.
 * - [저장하고 다음 미채점 학생 →]은 빈 소문항이 있으면 막고 어느 소문항인지 알린다. 바뀐 칸이 없으면 저장 없이 간다.
 *   다음 미채점 학생이 없으면 [저장하고 학생 목록으로]. 다 저장되면 서버가 그 화면으로 보낸다 (saveScoresAction).
 * - 바뀌었는지는 점수는 숫자 값으로, 메모는 앞뒤 공백을 지우고 본다 (grading-core scoreChanged). 같은 값을 한 줄 더 쌓지 않는다.
 * - 결과는 칸마다: 한 칸이 실패하면 이동하지 않고 그 칸에 알린다. 넣은 칸은 넣은 대로 남는다.
 * - cacheComponents는 지나온 답안지를 숨겨 두었다가 되살린다(Activity). 저장하지 않은 고친 값은 숨겨져도 남긴다
 *   (뒤로 가기·목록 링크로 떠나도 묻지 않고 버리지 않는다. 되살아나면 "저장 안 됨"으로 보이고 이동 줄이 다시 묻는다).
 *   서버의 지금 점수가 바뀐 칸은 고친 값 대신 서버 값을 보인다 (base 비교). 지난 결과·알림만 숨겨질 때 비운다.
 * - 채점할 수 없으면(editable false) 넣은 점수만 읽기로. 그 이유는 답안지 위 안내 한 곳에만 적는다.
 * - AI가 점수를 제안하거나 미리 채우지 않는다.
 */
export function GradingPanel({ examId, rows, editable, next }: { examId: number; rows: PanelRow[]; editable: boolean; next: ScoreNext }) {
  const router = useRouter();
  const session = useGradingSession();
  const workspace = useSheetWorkspace();
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [results, setResults] = useState<Record<number, ScoreItemFailure | "ok">>({});
  const [memoOpen, setMemoOpen] = useState<Record<number, boolean>>({});
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const inputs = useRef(new Map<number, HTMLInputElement>());
  const saveNextRef = useRef<() => void>(() => {});

  const answered = rows.filter((r): r is AnsweredRow => r.answerId !== null);
  const valueOf = (r: AnsweredRow) => {
    const d = drafts[r.answerId];
    return d && d.base === (r.current?.id ?? null) ? d : serverValue(r);
  };
  const isDirty = (r: AnsweredRow) => scoreChanged(valueOf(r), r.current);
  // 읽기 전용이면 고친 값이 없다 (이동 줄이 묻지 않게).
  const dirtyKey = (editable ? answered.filter(isDirty) : [])
    .map((r) => r.answerId)
    .join(",");

  // 저장하지 않은 칸을 이동 줄(SheetNav)에 알린다. 숨겨지거나 사라지면 빼고, 다시 보이면 다시 넣는다.
  useEffect(() => {
    const ids = dirtyKey === "" ? [] : dirtyKey.split(",").map(Number);
    for (const id of ids) unsavedScores.add(id);
    return () => {
      for (const id of ids) unsavedScores.delete(id);
    };
  }, [dirtyKey]);

  // Activity가 이 답안지를 숨길 때: 지난 결과("저장함"·오류)와 알림만 비운다. 고친 값은 남긴다 (위 머리말).
  useLayoutEffect(
    () => () => {
      setResults({});
      setNotice(null);
    },
    [],
  );

  const edit = (r: AnsweredRow, patch: Partial<Omit<Draft, "base">>) => {
    setDrafts((d) => ({ ...d, [r.answerId]: { ...valueOf(r), ...patch, base: r.current?.id ?? null } }));
    // 메모를 고치기 시작하면 칸을 연 채로 둔다 (다 지워도 칸이 사라져 커서가 빠지지 않게).
    if (patch.memo !== undefined) setMemoOpen((m) => ({ ...m, [r.answerId]: true }));
    setResults((x) => {
      const rest = { ...x };
      delete rest[r.answerId];
      return rest;
    });
    setNotice(null);
  };

  /** 라벨을 누르면 그 소문항 카드로 가고(한 소문항씩이면 전환), 그 줄의 점수 칸에 커서를 둔다. */
  const goTo = (r: PanelRow) => {
    if (workspace) {
      workspace.selectBySubId(r.subquestionId, { focusScore: false, scroll: true });
    } else {
      document.getElementById(`sq-${r.subquestionId}`)?.scrollIntoView({ block: "start" });
    }
    if (r.answerId !== null) inputs.current.get(r.answerId)?.focus({ preventScroll: true });
  };

  const save = (goNext: boolean) => {
    if (pending) return;
    // 새로 저장하거나 알림을 띄울 때마다 지난 결과("저장함"·칸 오류)를 비운다 (앞서 저장한 칸의 "저장함"이 남지 않게).
    setNotice(null);
    setResults({});
    if (goNext) {
      const blanks = answered.filter((r) => valueOf(r).points.trim() === "");
      if (blanks.length > 0) {
        setNotice({ kind: "error", text: profText.blankScores(blanks.map((r) => r.label)) });
        return;
      }
    }
    const changed = answered.filter(isDirty);
    const pointsOf = (r: AnsweredRow) => parsePointsText(valueOf(r).points);
    const bad = changed.filter((r) => {
      const points = pointsOf(r);
      return points === null || parseScoreInput({ points, memo: valueOf(r).memo }, r.maxPoints) === null;
    });
    if (bad.length > 0) {
      setResults((x) => ({ ...x, ...Object.fromEntries(bad.map((r) => [r.answerId, "invalid" as const])) }));
      return;
    }
    if (changed.length === 0) {
      if (goNext) router.push(scoreNextPath(examId, next));
      else setNotice({ kind: "info", text: profText.noScoreChanges });
      return;
    }
    const items = changed.map((r) => ({ answerId: r.answerId, points: pointsOf(r) as number, memo: valueOf(r).memo }));
    startTransition(async () => {
      const workSessionId = await session();
      let r: ScoresActionResult;
      try {
        // 다 저장되고 next가 있으면 서버가 다음 화면으로 보낸다 (이 await는 redirect로 끝난다).
        r = await saveScoresAction({ items, ...(workSessionId ? { workSessionId } : {}), ...(goNext ? { next } : {}) });
      } catch (e) {
        unstable_rethrow(e); // redirect는 Next.js가 처리한다 (오류로 보이지 않는다)
        setNotice({ kind: "error", text: profText.scoreErrors.error });
        return;
      }
      if ("results" in r) {
        const byAnswer = Object.fromEntries(r.results.map((x) => [x.answerId, x.ok ? ("ok" as const) : x.reason]));
        setResults((x) => ({ ...x, ...byAnswer }));
        if (!r.ok) setNotice({ kind: "error", text: profText.scoresFailed });
      } else {
        // bad_request(요청 모양·응시 섞임)는 칸의 점수 범위 오류가 아니라 일반 저장 실패로 알린다.
        setNotice({ kind: "error", text: profText.scoreErrors[r.reason] });
      }
    });
  };

  useEffect(() => {
    saveNextRef.current = () => save(true);
  });

  useEffect(() => {
    if (!workspace) return;
    workspace.registerScoreFocus((subId) => {
      const row = rows.find((x) => x.subquestionId === subId);
      if (row && row.answerId !== null) inputs.current.get(row.answerId)?.focus({ preventScroll: true });
    });
    workspace.registerSaveNext(editable ? () => saveNextRef.current() : null);
    return () => {
      workspace.registerScoreFocus(null);
      workspace.registerSaveNext(null);
    };
  }, [workspace, editable, rows]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
      aria-labelledby="grading-panel-title"
      className="card flex flex-col gap-3 p-4 text-sm"
    >
      <div className="flex flex-col gap-1">
        <h2 id="grading-panel-title">{profText.gradingPanelTitle}</h2>
        {editable && <p className="text-xs text-zinc-600">{profText.gradingPanelNote}</p>}
        {editable && (
          <p className="text-[0.6875rem] leading-relaxed text-zinc-500">
            {/* 좁은 점수 칸에서 "저장·다음"처럼 항목 중간이 끊기지 않게 ' · ' 단위로만 줄을 바꾼다. */}
            {profText.gradingShortcutHint.split(" · ").map((part, i) => (
              <Fragment key={part}>
                {i > 0 && " · "}
                <span className="whitespace-nowrap">{part}</span>
              </Fragment>
            ))}
          </p>
        )}
      </div>
      <ul className="flex flex-col">
        {rows.map((r) => {
          if (r.answerId === null) {
            return (
              <li key={r.subquestionId} className="flex items-baseline justify-between gap-2 border-t border-zinc-200 py-2 first:border-t-0">
                <button type="button" tabIndex={-1} onClick={() => goTo(r)} className="link text-left font-medium">
                  {r.label}
                </button>
                <span className="text-zinc-600">—</span>
              </li>
            );
          }
          const row = r as AnsweredRow;
          const v = valueOf(row);
          const dirty = isDirty(row);
          const result = results[row.answerId];
          const failed = result !== undefined && result !== "ok" ? result : null;
          // 메모 칸은 저장된 메모가 있으면 열어 둔다. 교수가 열거나 고치기 시작하면 그대로 연 채로 (memoOpen).
          const memoShown = memoOpen[row.answerId] ?? serverValue(row).memo !== "";
          const errorId = `score-error-${row.answerId}`;
          const memoId = `score-memo-${row.answerId}`;
          const isActiveSub = workspace?.viewMode === "single" && workspace.activeSubId === row.subquestionId;
          return (
            <li
              key={row.subquestionId}
              className={`flex flex-col gap-1.5 border-t border-zinc-200 py-2.5 first:border-t-0 ${isActiveSub ? "-mx-2 rounded-md bg-brand-50/60 px-2" : ""}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <button type="button" tabIndex={-1} onClick={() => goTo(row)} className="link text-left font-medium">
                  {row.label}
                </button>
                {editable && dirty && (row.current !== null || v.points !== "") && <span className="text-xs text-amber-700">{profText.unsaved}</span>}
                {editable && !dirty && result === "ok" && <span className="text-xs text-emerald-700">{profText.saved}</span>}
              </div>
              {editable ? (
                <>
                  <div className="flex items-center gap-2">
                    <input
                      ref={(el) => {
                        if (el) inputs.current.set(row.answerId, el);
                        else inputs.current.delete(row.answerId);
                      }}
                      // 숫자 칸(type=number)은 마우스 휠·화살표 키로 값이 바뀐다. 글 칸에 숫자 자판으로 받고, 범위는 저장할 때 본다.
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={`${row.label} ${profText.scoreLabel(row.maxPoints)}`}
                      aria-invalid={failed === "invalid" || undefined}
                      aria-describedby={failed ? errorId : undefined}
                      title={row.current ? `${profText.currentScore(row.current.points)} · ${time.format(new Date(row.current.createdAt))}` : undefined}
                      value={v.points}
                      onChange={(e) => edit(row, { points: e.target.value })}
                      // 저장하는 동안에도 칸을 잠그지 않는다 (Enter로 저장해도 커서가 남게). 고치기만 막는다.
                      readOnly={pending}
                      className={`input w-20 tabular-nums ${failed === "invalid" ? "input-invalid" : ""}`}
                    />
                    <span className="text-zinc-600 tabular-nums">/ {row.maxPoints}</span>
                    <button
                      type="button"
                      aria-expanded={memoShown}
                      aria-controls={memoId}
                      onClick={() => setMemoOpen((m) => ({ ...m, [row.answerId]: !memoShown }))}
                      className="link ml-auto text-xs"
                    >
                      {profText.memoToggle}
                    </button>
                  </div>
                  <input
                    id={memoId}
                    hidden={!memoShown}
                    aria-label={`${row.label} ${profText.memoLabel}`}
                    aria-describedby={failed ? errorId : undefined}
                    value={v.memo}
                    onChange={(e) => edit(row, { memo: e.target.value })}
                    maxLength={2000}
                    readOnly={pending}
                    className="input"
                  />
                </>
              ) : (
                <p className="text-zinc-700 tabular-nums">
                  {row.current ? `${row.current.points} / ${row.maxPoints}` : "—"}
                  {row.current?.memo && <span className="text-zinc-600"> · {row.current.memo}</span>}
                </p>
              )}
              {failed && (
                <p id={errorId} role="alert" className="text-xs text-red-700">
                  {profText.scoreErrors[failed]}
                </p>
              )}
              {row.history.length > 0 && (
                <details className="text-xs text-zinc-600">
                  <summary className="cursor-pointer">
                    {profText.scoreHistory} ({row.history.length})
                  </summary>
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {[...row.history].reverse().map((h) => (
                      <li key={h.id}>
                        {profText.points(h.points)} · {time.format(new Date(h.createdAt))}
                        {h.memo && ` · ${h.memo}`}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {editable && (
        <div className="flex flex-col gap-2 border-t border-zinc-200 pt-3">
          {notice?.kind === "error" && (
            <p role="alert" className="text-xs text-red-700">
              {notice.text}
            </p>
          )}
          {notice?.kind === "info" && (
            <p role="status" className="text-xs text-zinc-600">
              {notice.text}
            </p>
          )}
          <button type="button" disabled={pending} onClick={() => save(true)} className="btn btn-primary">
            {next.kind === "attempt" ? profText.saveAndNextUnscored : profText.saveAndToRoster}
          </button>
          <button type="submit" disabled={pending} className="btn btn-secondary">
            {profText.saveScores}
          </button>
        </div>
      )}
    </form>
  );
}
