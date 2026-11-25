import { profText } from "./text";

/**
 * 확인 답 일치 배지. 색은 globals.css .verdict-*, 이름은 글자로도 보인다 (색만으로 뜻을 전하지 않는다).
 * count를 주면 예전 응시의 네 칸처럼 짧은 이름과 숫자('일부 2', title '일부 맞음')를 넣고, 0이면 회색 기본 배지로 둔다.
 */
export function VerdictBadge({ verdict, count }: { verdict: string; count?: number }) {
  if (count === undefined) return <span className={`badge verdict-${verdict}`}>{profText.verdictNames[verdict] ?? verdict}</span>;
  return (
    <span className={count > 0 ? `badge verdict-${verdict} tabular-nums` : "badge tabular-nums"} title={profText.verdictNames[verdict]}>
      {profText.verdictShort[verdict] ?? verdict} {count}
    </span>
  );
}

/** 예전 응시의 확인 답 일치 네 칸 + 판정 안 됨. */
export function VerdictTallyBadges({ tally }: { tally: { match: number; partial: number; mismatch: number; no_answer: number; unjudged: number } }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {(["match", "partial", "mismatch", "no_answer"] as const).map((v) => (
        <VerdictBadge key={v} verdict={v} count={tally[v]} />
      ))}
      {tally.unjudged > 0 && <span className="text-xs text-zinc-600">· {profText.verdictUnjudged(tally.unjudged)}</span>}
    </span>
  );
}
