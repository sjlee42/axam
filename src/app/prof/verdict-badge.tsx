import { profText } from "./text";

/** 확인 답 일치 배지 (회차 응시의 응시 판정). 색은 globals.css .verdict-*, 이름은 글자로도 보인다. */
export function VerdictBadge({ verdict }: { verdict: string }) {
  return <span className={`badge verdict-${verdict}`}>{profText.verdictNames[verdict] ?? verdict}</span>;
}
