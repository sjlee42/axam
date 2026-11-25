"use client";

// 창 벗어남 기록 (2번 지시서 2절): 탭이 숨거나(visibilitychange) 창이 포커스를 잃으면(blur) "나감", 돌아와 보이면서 포커스를 얻으면 "돌아옴".
// 둘이 같이 와도 한 번만 보낸다 (나간 상태를 기억한다). 시각은 서버가 적는다.
// 응시 중이면 쓰던 소문항(마지막으로 포커스가 간 답 칸 #answer-{id}, 없으면 열린 소문항)을, 확인 질문 중이면 회차를 함께 보낸다.
// 기록은 응시를 막지 않는다: 결과를 보지 않고, 실패해도 다시 보내지 않는다. 숨는 순간에도 끝까지 가도록 keepalive로 보낸다.
import { useEffect, useRef } from "react";

const ANSWER_ID = /^answer-(\d+)$/;

// 나간 상태는 화면 하나보다 오래 산다: 확인 질문은 회차마다 화면이 새로 그려지므로, 나가 있는 동안 바뀌어도 돌아옴을 보낸다.
let away = false;

export function useAwayLog(opts: { subquestionId?: number | null; round?: number | null }) {
  const latest = useRef(opts);
  useEffect(() => {
    latest.current = opts;
  });

  useEffect(() => {
    let lastAnswer: number | null = null;

    const send = (kind: "leave" | "return") => {
      const { subquestionId, round } = latest.current;
      void fetch("/exam/away", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, subquestionId: lastAnswer ?? subquestionId ?? null, round: round ?? null }),
      }).catch(() => {});
    };
    const leave = () => {
      if (away) return;
      away = true;
      send("leave");
    };
    const back = () => {
      if (!away || document.visibilityState !== "visible" || !document.hasFocus()) return;
      away = false;
      send("return");
    };
    const onVisibility = () => (document.visibilityState === "hidden" ? leave() : back());
    const onFocusIn = (e: FocusEvent) => {
      const m = e.target instanceof HTMLElement ? ANSWER_ID.exec(e.target.id) : null;
      if (m) lastAnswer = Number(m[1]);
    };

    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
    };
  }, []);
}
