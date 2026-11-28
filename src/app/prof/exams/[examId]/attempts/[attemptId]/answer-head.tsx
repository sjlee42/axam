import { profText } from "../../../../text";

/**
 * 답안 칸 머리 줄 (하이라이트 있는 답안 signals.tsx · 없는 답안 page.tsx PlainAnswer가 같이 쓴다). 서버·클라이언트 어디서나 그린다.
 * 왼쪽 라벨, 오른쪽에 meta('낸 시각 · 시작 후 21분 · 194 / 300자')와 action([하이라이트 끄기]).
 * md 이상에서는 한 줄로 두고 줄이지 않는다: 라벨·버튼은 줄바꿈하지 않고, meta만 제 칸 안에서 두 줄까지 접힌다 (text-xs 16px × 2 = 32px).
 * 그래서 줄 높이가 .answer-head의 44px를 넘지 않아 답안 상자와 첫 기준 카드의 윗선이 맞는다. 글은 자르지 않는다.
 * md 아래(한 칸)는 윗선을 맞출 옆 칸이 없으니 오른쪽 덩어리가 다음 줄로 내려가도 된다.
 */
export function AnswerHead({ meta, action }: { meta?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="answer-head">
      <span className="shrink-0 whitespace-nowrap text-base font-bold text-ink">{profText.answerTitle}</span>
      {(meta || action) && (
        <div className="ml-auto flex min-w-0 items-center gap-3">
          {meta && <span className="min-w-0 text-right text-xs leading-4 text-zinc-600 tabular-nums">{meta}</span>}
          {action && <div className="shrink-0 whitespace-nowrap">{action}</div>}
        </div>
      )}
    </div>
  );
}
