import type { ActionMessage } from "./use-action";

/**
 * useAction의 글 한 줄. 됐으면 status(초록), 안 됐으면 alert(빨강). className은 색 앞에 붙는다.
 * parts.tsx는 서버 전용(professor/read/auth.ts)을 불러 클라이언트 컴포넌트가 쓸 수 없어 따로 둔다.
 */
export function MessageLine({ message, className, as: Tag = "p" }: { message: ActionMessage | null; className?: string; as?: "p" | "span" }) {
  if (!message) return null;
  const color = message.ok ? "text-emerald-700" : "text-red-700";
  return (
    <Tag role={message.ok ? "status" : "alert"} className={className ? `${className} ${color}` : color}>
      {message.text}
    </Tag>
  );
}
