"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";

import { deleteExamAction } from "./actions";
import { MessageLine } from "./message-line";
import { profText } from "./text";
import { TrashIcon } from "./trash-icon";
import { reasonText, useAction } from "./use-action";

/** 로그인 칸과 같은 비밀번호 길이 상한 (auth-core). */
const MAX_PASSWORD = 200;

type DeleteExamButtonProps = {
  examId: number;
  title: string;
  /** 응시 기록이 있어 지울 수 없음 (버튼을 막고 이유를 보인다. 서버도 다시 막는다). */
  locked: boolean;
  /** 지운 뒤: 목록이면 다시 그리고(refresh), 시험 화면이면 목록으로 옮긴다(list). */
  after: "refresh" | "list";
};

/**
 * 시험 지우기: 휴지통 버튼 → 확인 창(dialog) → 교수 비밀번호. 비밀번호는 서버가 다시 확인한다 (write/exams.ts).
 * 확인 창은 브라우저의 dialog(showModal)라 Esc·바깥 포커스 가두기를 브라우저가 맡는다. 지우는 중에는 닫지 않는다.
 */
export function DeleteExamButton({ examId, title, locked, after }: DeleteExamButtonProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState("");
  const { pending, message, setMessage, run } = useAction();
  const router = useRouter();
  const headingId = useId();

  const open = () => {
    setPassword("");
    setMessage(null);
    dialogRef.current?.showModal();
  };
  const close = () => {
    if (!pending) dialogRef.current?.close();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(() => deleteExamAction({ examId, password }), {
      ok: () => {
        dialogRef.current?.close();
        if (after === "list") router.replace("/prof");
        else router.refresh();
      },
      fail: (r) => {
        setPassword("");
        return reasonText(profText.deleteExamErrors, r.reason);
      },
    });
  };

  if (locked) {
    return (
      <span title={profText.deleteExamLocked} className="inline-flex">
        <button type="button" disabled aria-label={`${profText.deleteExamLabel(title)} (${profText.deleteExamLocked})`} className="btn btn-danger btn-sm">
          <TrashIcon />
        </button>
      </span>
    );
  }

  return (
    <>
      <button type="button" onClick={open} title={profText.deleteExam} aria-label={profText.deleteExamLabel(title)} className="btn btn-danger btn-sm">
        <TrashIcon />
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={headingId}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-zinc-200 bg-white p-6 text-zinc-900 shadow-xl backdrop:bg-black/40"
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          <h2 id={headingId}>{profText.deleteExamTitle}</h2>
          <p className="text-sm text-zinc-700">{profText.deleteExamBody(title)}</p>
          <label className="flex flex-col gap-1">
            <span className="label">{profText.deleteExamPassword}</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              maxLength={MAX_PASSWORD}
              value={password}
              disabled={pending}
              onChange={(e) => setPassword(e.target.value)}
              className="input"
            />
          </label>
          <MessageLine message={message} className="text-sm" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={pending} className="btn btn-secondary">
              {profText.deleteExamCancel}
            </button>
            <button type="submit" disabled={pending || password.length === 0} className="btn btn-danger">
              {pending ? profText.deleteExamPending : profText.deleteExamConfirm}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** 휴지통 그림 (선 아이콘, 글자색을 따른다). */
