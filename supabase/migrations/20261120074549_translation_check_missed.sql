-- 번역 확인을 (일부라도) 못 받은 응시를 교수 답안지에 표시한다 (11.20 크레딧 소진 때 외국어 학생이 표시 없이 완료로 끝남).
-- 기준: 01_기획/FRD.md 8절 장애 처리·10절 번역 확인, src/lib/student/translation-check-core.ts
--
--   * 번역 확인 화면을 처음 준비할 때 한 칸이라도 번역·역번역·뜻 비교가 실패하면 서버가 그 시각을 적는다.
--   * 학생이 [다시 시도]를 눌러 모든 칸이 성공하면 null로 되돌린다. 그래도 실패하면 남긴 채 완료로 넘긴다.
--   * "뜻이 달라진 문장 없음"(성공, 확인 줄 0)과 "실패"는 다른 기록으로 구분할 수 없어서 따로 둔다.
--   * 한국어 응시이거나 번역 확인을 다 받았으면 null.

alter table public.attempts
  add column translation_check_missed_at timestamptz;

comment on column public.attempts.translation_check_missed_at is '번역 확인을 (일부라도) 못 받은 상태로 남은 시각, 재시도로 다 받으면 null';
