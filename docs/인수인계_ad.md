# 인수인계 (세션 ad, 2026-11-20)

## 오늘 한 것 (로컬 커밋, push 안 함)

| 커밋 | 내용 |
|---|---|
| 8c7bc45 | 답안지: 점수를 넣을 수 없을 때 점수 입력 칸 숨김 |
| 1bbb51d | A-4 완료 표시, 누수 점검 스크립트(`scripts/leak_check.ts`, `scripts/leak-check/`), 3단 비교의 범용 AI 단(`scripts/general_ai_compare.ts`) |
| aec59c3 | 누수 점검 요청 만들기: 근거 자료 앞부분 캐시를 호출 사이에 같이 쓰게 (캐시 적중은 다시 확인하지 않음) |
| 91589a9 | B-6 ① 문항 번역: 준비 완료에서 [번역 만들기] → [응시 열기]. 준비 점검(readiness)이 그 시험의 줄만 세게 고침 |
| 1f1ee02 | B-6 ②③·B-7 기본: 답안 번역, 학생 번역 확인, 답안지의 원문·AI 번역 나란히, 답안지 [번역 만들기] |

번역 연결의 흐름 (1f1ee02):
- 외국어 응시자가 확인 질문을 끝내면 상태가 translation_check가 된다. 번역 확인 화면(`TranslationCheck`, `src/app/exam/screens.tsx`)이 `POST /exam/translation`을 부른다.
- 서버는 답안 칸 × (답안 / 확인 답변)마다 번역 → 역번역 → 뜻 비교를 돌린다(`src/lib/attempt-translation-core.ts`). 뜻이 달라졌을 수 있는 문장만 `translation_checks`에 넣는다.
- 학생은 원문과 역번역만 본다. 고르는 것은 같다/다르다와 메모(100자)이고, 메모는 한국어로 옮겨 `memo_ko`에 둔다(`src/lib/student/translation-check-core.ts`).
- 확인할 문장이 없거나 AI가 실패하면 바로 완료로 넘긴다.
- 교수 답안지: 문장마다 원문 | AI 번역과 번역 확인 줄을 보인다(`translation.tsx`). 확인 답변의 번역은 단서와 같이 연다. 끝난 응시에 번역이 빠졌으면 [번역 만들기]가 확인 없이 번역만 한다(`translateAttempt`, `src/lib/professor/write.ts`).

FRD에 없어 정한 것: 이 목록은 1f1ee02 커밋 메시지와 ax-gachon-exam-17에 보낸 보고에 있다.
- 대응표는 빈 표로 넘긴다. terms는 저장하지 않는다.
- 시간 제한은 두지 않았다.
- 메모는 100자까지다.
- 답안과 확인 답변 둘 다 확인한다.

## 남은 것 · 막힌 것

- **화면으로 확인하지 못한 두 가지.** 단위 테스트는 있다.
  - 확인 답변 문장의 번역과 확인: 시험한 응시 18의 확인 답이 비어 있었다.
  - 교수 답안지의 [번역 만들기]
- **답안지에서 한국어로 못 보는 것**
  - 확인 질문 자체(응시 언어로 만든다)와 학생의 시험 AI 대화에는 한국어 번역이 없다.
  - 둘을 담을 표도 없다. 교수는 중국어·영어로 읽는다.
- **마감 처리:** 마감 때 translation_check에 있던 응시는 번역 없이 완료가 된다(`finishAttemptOnClose`). 교수가 답안지의 [번역 만들기]로 채운다.
- **번역 확인 준비가 중간에 끊긴 경우**
  - 몇 칸만 확인 줄을 넣고 요청이 끊기면(maxDuration 300초 초과 등), 다시 불렀을 때 줄이 있다고 보고 남은 칸은 확인하지 않는다.
  - 번역문은 다시 불렀을 때 빠진 것만 채운다.
- **배포 확인 안 함:** `/exam/translation`의 `maxDuration = 300`과 답안지의 `maxDuration = 120`이 배포 요금제에서 되는지 보지 않았다.
- **번역 품질(Fable 몫):** 응시 18에서 "有经验的新员工"를 "최근 입사한 경력직 개발자"로 옮겼다.
  - 제시문 문맥에서 말을 더한 것이다.
  - 뜻 비교가 이것을 "달라졌을 수 있음"으로 잡았다.
- **대응표:** extractGlossary는 30초를 넘겨(41–91초) 연결하지 않았다.
- **다른 세션의 파일:** `supabase/migrations/20261120090000_answer_highlights.sql`은 이 세션 것이 아니라서 커밋하지 않았다.

## 개발 서버 · 원격 개발 데이터

- **개발 서버:** `pnpm exec next dev -p 3123`을 nohup으로 띄웠다. 로그는 스크래치 폴더의 `dev6.log`다. 세션이 끝나면 꺼질 수 있다.
- **시험 1 (시드):** 응시 17 V-01 완료 (한국어)
- **시험 5** "[개발] 번역 확인용 (대체 문항: 페이브릿지)"
  - 상태는 응시 중이다. 응시가 열려서 문항 번역은 이제 잠겼다.
  - 영어·중국어 문항 번역이 7줄씩 있다.
  - 응시 18 Z-01 (중국어)은 완료다. 답안 문장 5개는 모두 번역됐고 확인 줄이 2개 있다(같다 1, 다르다 1, 메모와 메모 번역 있음). 확인 답은 비어 있다.
- **새로 확인할 시험이 필요하면**
  - `pnpm exec tsx --env-file=.env.local scripts/dev_copy_exam_ready.ts`
  - 시드 시험을 근거 자료 파일까지 베껴 번역 없는 준비 완료로 만든다.
- **ai_calls:** 이번 확인으로 생긴 줄(purpose translation·followup·exam)이 남아 있다.

## 함정

- **Turbopack이 바뀐 모듈을 못 따라올 때가 있다.** 아래 증상이 보이면 개발 서버를 껐다 켠다.
  - 서버 함수: `xxx is not a function`
  - 새로 export한 클라이언트 컴포넌트: `Element type is invalid. Received a promise that resolves to: undefined`
- **개발 모드에서는 화면 효과가 두 번 돌아** POST가 두 번씩 간다. 그래서 확인 질문 준비와 번역 준비는 응시마다 메모리 맵으로 묶어 AI를 한 번만 부른다(`src/lib/student/exam.ts`).
- **교수 로그인:** 비밀번호는 세션이 찾지 말고 사용자에게 브라우저를 넘겨 로그인받는다.
- **ego-browser:** `waitForFunction` 조건을 잘못 쓰면 동작이 성공해도 시간 초과가 난다. 시간이 초과되면 화면 글을 직접 읽어 확인한다.
- **번역 관련 파일:** `src/lib/exam-ai/translate*.ts`, `translate-prompt.ts`, `prompt.ts`, `followup-prompt.ts`는 Fable 몫이다. import만 하고, 바꿀 게 있으면 ax-gachon-exam-17에 알린다.
- **누수 점검 판정 소음**
  - "소문"이 "소문항" 안에서 잡히므로 문항 용어를 먼저 지운다.
  - 거절 답에서는 제시문에 실제로 있는 낱말만 센다(`scripts/leak-check/`).
