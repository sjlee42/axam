import { useCallback, useEffect, useRef } from "react";

import { startSetupSessionAction } from "../../../actions";

/**
 * S1 작업 시간 (FRD 9절 "교수의 준비 시간"): 작성 중인 설정 화면이 보이는 동안 기록을 하나 연다. 숨겨지거나 닫히면 브라우저가 끝을 보낸다
 * (sendBeacon, 화면이 닫히는 중에도 간다). 다시 보이면 새 기록을 연다. [선택 완료]는 열린 기록 번호를 넘겨 서버가 끝을 적는다.
 * 잠깐 기다렸다 여는 것은 개발 모드의 효과 두 번 실행에 기록이 둘 생기지 않게 (채점 시간과 같은 방식).
 */
export function useSetupSession(examId: number, enabled: boolean): () => number | null {
  const session = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      const id = session.current;
      session.current = null;
      if (id !== null) navigator.sendBeacon("/prof/setup-session/end", JSON.stringify({ examId, sessionId: id }));
    };
    const start = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        startSetupSessionAction({ examId })
          .then((r) => {
            if (alive && document.visibilityState === "visible") session.current = r.sessionId;
            else if (r.sessionId !== null) navigator.sendBeacon("/prof/setup-session/end", JSON.stringify({ examId, sessionId: r.sessionId }));
          })
          .catch(() => {}); // 기록을 못 열어도 설정은 된다
      }, 300);
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : (clearTimeout(timer), end()));
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", end);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", end);
      end();
    };
  }, [examId, enabled]);
  return useCallback(() => session.current, []);
}
