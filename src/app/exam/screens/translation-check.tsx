"use client";

// 번역 확인 (B-7 기본, 외국어 응시자만): 준비 화면과 줄마다 같다/다르다 + 메모 받기.
import { useState, useTransition } from "react";

import type { TermPair } from "@/lib/glossary";
import type { CheckItem } from "@/lib/student/exam";
import { TRANSLATION_MEMO_MAX } from "@/lib/student/translation-check-core";

import { replyTranslationChecksAction } from "../actions";
import { t, type Lang } from "../i18n";
import type { TranslationCheckResponse } from "../translation/route";
import { usePollPrepare, type PollStep } from "../use-poll-prepare";
import { isSessionProblem, type SessionProblem } from "../use-timed-sheet";
import { SessionBanner, type Text } from "./common";

/**
 * 번역 확인 (B-7 기본). 열면 서버가 답안·확인 답을 한국어로 옮기고 뜻이 달라졌을 수 있는 문장을 찾는다 (route).
 * 그런 문장이 없으면 서버가 바로 완료로 넘기고 화면을 다시 그린다. 있으면 원문과 역번역을 보여 주고 줄마다 같다/다르다 + 메모를 받는다.
 * 준비가 (한 칸이라도) 실패하면 [다시 시도]를 한 번 보인다. 그래도 실패하면 준비된 줄만 받거나, 없으면 "제출은 완료, 번역 확인은 못 받음"을 알린다.
 * 학생은 한국어 번역문을 보지 않는다. 답안은 고칠 수 없다. 시간 제한은 두지 않았다.
 */
export function TranslationCheck({ language }: { language: Lang | null }) {
  const text = t(language);
  const [view, setView] = useState<{ items: CheckItem[]; terms: TermPair[]; missed: boolean } | null>(null);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [slow, setSlow] = useState(false);
  /** 처음 준비가 실패해 [다시 시도]를 기다린다. */
  const [failed, setFailed] = useState(false);
  /** 재시도도 실패해 번역 확인 없이 완료됐다. */
  const [missed, setMissed] = useState(false);
  const [retry, setRetry] = useState(false);
  const [blocked, setBlocked] = useState(false);

  usePollPrepare<TranslationCheckResponse>("/exam/translation", JSON.stringify({ retry }), (r): PollStep => {
    if (r?.ok && r.done) {
      if (!r.missed) return "refresh";
      setMissed(true);
      return "done";
    }
    if (r?.ok && "failed" in r) {
      setSlow(false);
      setFailed(true);
      return "done";
    }
    if (r?.ok) {
      setView({ items: r.items, terms: r.terms, missed: r.missed === true });
      return "done";
    }
    if (r && isSessionProblem(r)) {
      setProblem(r.reason);
      return "done";
    }
    if (r && r.reason === "wrong_stage") return "refresh";
    // 서버가 이 화면의 요청을 막았다(접속 주소 설정 문제). 다시 불러도 같으므로 멈추고 알린다.
    if (r && r.reason === "forbidden") {
      setBlocked(true);
      return "done";
    }
    setSlow(true);
    return "retry";
  });

  if (problem) {
    return (
      <div className="page max-w-3xl gap-3">
        <SessionBanner problem={problem} />
      </div>
    );
  }
  if (blocked) {
    return (
      <div className="page max-w-3xl gap-3">
        <p role="alert" className="notice notice-error">
          {text.requestBlocked}
        </p>
      </div>
    );
  }
  if (missed) {
    return (
      <div className="page max-w-3xl gap-3">
        <p role="status">{text.tcMissed}</p>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="page max-w-3xl gap-3">
        <p role="status">{text.tcPrepareFailed}</p>
        <button
          type="button"
          className="btn btn-primary self-start"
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
      <div className="page max-w-3xl gap-3">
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
    <div className="page max-w-3xl">
      <h1>{text.tcTitle}</h1>
      <p className="text-zinc-700">{text.tcIntro}</p>
      {missed && <p className="text-sm text-amber-800">{text.tcMissedPart}</p>}
      {terms.length > 0 && <TermsTable terms={terms} text={text} />}
      {problem && <SessionBanner problem={problem} />}
      <ol className="flex flex-col gap-4">
        {items.map((item) => (
          <CheckRow
            key={item.sentenceId}
            item={item}
            agrees={agrees[item.sentenceId]}
            memo={memos[item.sentenceId] ?? ""}
            pending={pending}
            onAgree={(v) => setAgrees((a) => ({ ...a, [item.sentenceId]: v }))}
            onMemo={(memo) => setMemos((m) => ({ ...m, [item.sentenceId]: [...memo].slice(0, TRANSLATION_MEMO_MAX).join("") }))}
            text={text}
          />
        ))}
      </ol>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button type="button" onClick={submit} disabled={pending} className="btn btn-primary self-start">
        {pending ? text.working : text.tcSubmit}
      </button>
    </div>
  );
}

/** 이 시험의 용어집 (원어 → 한국어). 번역이 이 대응을 따랐다는 것을 보여 준다. */
function TermsTable({ terms, text }: { terms: TermPair[]; text: Text }) {
  return (
    <section className="flex flex-col gap-2 card text-sm">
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
  );
}

/** 확인할 문장 한 줄: 원문, 역번역, 같다/다르다, 메모. */
function CheckRow(props: {
  item: CheckItem;
  agrees: boolean | undefined;
  memo: string;
  pending: boolean;
  onAgree: (v: boolean) => void;
  onMemo: (memo: string) => void;
  text: Text;
}) {
  const { item, agrees, memo, pending, onAgree, onMemo, text } = props;
  const name = `tc-${item.sentenceId}`;
  return (
    <li className="flex flex-col gap-3 card">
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
            <input type="radio" name={name} checked={agrees === v} disabled={pending} onChange={() => onAgree(v)} />
            {v ? text.tcAgree : text.tcDisagree}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-zinc-600">{text.tcMemo(TRANSLATION_MEMO_MAX)}</span>
        <textarea className="input" rows={2} value={memo} disabled={pending} onChange={(e) => onMemo(e.target.value)} />
        <span className="self-end text-xs text-zinc-500">
          {[...memo].length}/{TRANSLATION_MEMO_MAX}
        </span>
      </label>
    </li>
  );
}
