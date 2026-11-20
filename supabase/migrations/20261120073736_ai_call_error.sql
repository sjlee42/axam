-- 실패한 AI 호출의 원인을 ai_calls에 짧게 남긴다 (11.20 크레딧 소진 때 모든 호출이 api_error로만 남아 따로 재현해야 했다).
-- 기준: 01_기획/데이터구조.md ai_calls, src/lib/ai/claude.ts
--
--   * error: 실패했을 때만 채운다. 성공한 줄은 null.
--     모양은 "HTTP status + Anthropic 에러 type: 메시지" (예: "400 invalid_request_error: Your credit balance is too low ...").
--     시간 초과·연결 실패·안전 거절은 "timeout", "connection: socket hang up", "refusal"처럼 남는다.
--   * 200자 안으로 잘라서 넣는다 (앱이 자르고, DB가 한 번 더 막는다). 보낸 내용(문항·답안)은 넣지 않는다. 에러 메시지만.
--   * 예전 줄은 null로 남는다.

alter table public.ai_calls
  add column error text check (char_length(error) <= 200);

comment on column public.ai_calls.error is '실패 원인 (HTTP status·에러 type·메시지 200자 이내). 성공이면 null';
