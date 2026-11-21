"use client";

import { runAfterExamAction } from "../../actions";
import { MessageLine } from "../../message-line";
import { profText } from "../../text";
import { reasonText, useAction } from "../../use-action";

/**
 * 학생 목록의 [하이라이트 만들기] (after-exam-run-core): 끝난 응시마다 채점 기준에 맞춘 하이라이트와 확인 답 일치를 만든다.
 * pending은 아직 빠진 응시 수 (0이면 부르는 쪽이 그리지 않는다). 여러 번 눌러도 이미 만든 것은 건너뛴다.
 */
export function AfterExam({ examId, pending }: { examId: number; pending: number }) {
  const { pending: running, message, run } = useAction();
  const make = () =>
    run(() => runAfterExamAction({ examId }), {
      ok: (r) => ({ ok: r.highlights.failed + r.verdicts.failed + r.errors === 0, text: profText.afterExamDone(r) }),
      fail: (r) => reasonText(profText.afterExamErrors, r.reason),
    });

  return (
    <div className="notice notice-warn flex flex-col gap-2 text-sm">
      <p className="font-medium">{profText.afterExamTitle}</p>
      <p>{profText.afterExamNote(pending)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={running} onClick={make} className="btn btn-primary">
          {profText.afterExamButton}
        </button>
        {running && <span className="text-zinc-600">{profText.afterExamWorking}</span>}
      </div>
      <MessageLine message={message} />
    </div>
  );
}
