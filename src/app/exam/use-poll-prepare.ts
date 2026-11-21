// 확인 질문·번역 확인 준비 화면의 공통 동작: 준비될 때까지 route에 POST → 응답을 화면이 풀이 → 필요하면 잠시 뒤 다시.
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { postJson } from "./post-json";

/** 준비가 안 됐을 때 다시 부르는 간격. 서버가 못 만든 칸만 다시 만든다. */
const PREPARE_RETRY_MS = 5000;

/** 응답을 본 뒤 할 일: 멈춤 / 화면 다시 그리기(서버가 다음 단계로 넘김) / 잠시 뒤 다시 부르기. */
export type PollStep = "done" | "refresh" | "retry";

/**
 * 화면이 열려 있는 동안 url에 POST를 반복한다. 응답(실패면 null)은 onResponse가 풀이하고 자기 상태를 바꾼다.
 * body가 바뀌면(번역 확인의 [다시 시도]) 처음부터 다시 부른다. 화면을 떠나면 늦게 온 응답은 버리고 타이머도 지운다.
 */
export function usePollPrepare<R>(url: string, body: string | undefined, onResponse: (r: R | null) => PollStep): void {
  const router = useRouter();
  const handle = useRef(onResponse);
  useEffect(() => {
    handle.current = onResponse;
  });

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function run() {
      const r = await postJson<R>(url, body === undefined ? {} : { body });
      if (stopped) return;
      const step = handle.current(r);
      if (step === "refresh") router.refresh();
      else if (step === "retry") timer = setTimeout(run, PREPARE_RETRY_MS);
    }
    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [router, url, body]);
}
