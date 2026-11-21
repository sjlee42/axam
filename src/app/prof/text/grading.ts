import { ATTEMPT_NOT_FOUND, EXAM_NOT_FOUND, failTexts, NOT_LOGGED_IN, SAVE_FAILED } from "./common";

/** 답안지: 점수, 하이라이트 켬·끔, 확신 전·후, 단서, 확인 답 일치, 직접 물어볼 학생. */
export const gradingText = {
  scoreLabel: (max: number) => `점수 (0 ~ ${max})`,
  memoLabel: "메모",
  saveScore: "점수 저장",
  saved: "저장함",
  unsaved: "저장 안 됨",
  currentScore: (p: number) => `지금 점수 ${p}점`,
  scoreHistory: "이전 점수",
  scoreErrors: {
    not_found: "이 답안을 찾을 수 없습니다.",
    conflict: "지금은 점수를 넣을 수 없습니다 (시험이 채점 중이고 응시가 완료일 때만).",
    invalid: "점수는 0부터 배점 합까지, 소수 한 자리까지 넣을 수 있습니다.",
    highlights_pending: "하이라이트가 아직 다 만들어지지 않아 점수를 넣을 수 없습니다. 화면을 새로 고쳐 주세요.",
    not_logged_in: NOT_LOGGED_IN,
    error: SAVE_FAILED,
  },
  // 하이라이트 켬·끔 배정 (C-5 3), 점수 CSV (C-5 7)
  highlightsLabel: "하이라이트",
  highlightsValue: (v: boolean | null) => (v === null ? "—" : v ? "켬" : "끔"),
  splitTitle: "나눠 채점 비교",
  splitNote:
    "답안을 반반 나눠 반은 하이라이트를 켜고 반은 끄고 채점합니다. 분량이 비슷하도록 시스템이 나누고 기록합니다. 답안지를 하나도 열기 전에 한 번만 할 수 있고(답안지를 하나라도 열면 나눌 수 없습니다), 나눈 뒤에는 바꿀 수 없습니다.",
  splitButton: "하이라이트 켬·끔 나누기",
  splitConfirm: "완료된 응시를 반반 나눕니다. 나눈 뒤에는 바꿀 수 없습니다. 나눌까요?",
  splitDone: (on: number, off: number) => `나눴습니다: 켬 ${on}명 · 끔 ${off}명`,
  splitErrors: {
    invalid: "요청이 올바르지 않습니다.",
    not_found: EXAM_NOT_FOUND,
    not_grading: "시험이 채점 중일 때 나눕니다.",
    started: "이미 답안지를 열었거나 점수를 넣어 나눌 수 없습니다.",
    already: "이미 나눴습니다.",
    empty: "완료된 응시가 없습니다.",
    conflict: "그사이 점수가 들어왔거나 다른 화면에서 먼저 나눴습니다. 화면을 새로 고쳐 주세요.",
    ...failTexts("나누지"),
  } as Record<string, string>,
  splitGateTitle: "먼저 하이라이트 켬·끔을 나눌지 정하세요",
  splitGateNote:
    "나눠 채점 비교를 하려면 답안지를 열기 전에 학생 목록에서 나눠야 합니다. 나누기 전 답안지는 하이라이트를 켠 채 보여서, 먼저 본 답안이 '끔'으로 가면 비교가 섞입니다. 나누지 않고 열면 이 시험은 더 나눌 수 없습니다.",
  splitGateGo: "학생 목록에서 나누기",
  splitGateSkip: "나누지 않고 채점하기",
  highlightsOffNote: "이 답안지는 나눠 채점 비교에서 하이라이트 끔 쪽입니다. 하이라이트를 보여 주지 않습니다.",
  // 하이라이트 준비 (보안 점검 중요 7): 다 준비되기 전에는 채점을 시작하지 않는다
  highlightsPendingNote: (pending: number, mineReady: boolean) =>
    `하이라이트가 아직 다 만들어지지 않아 채점을 시작하지 않습니다 (준비 안 된 응시 ${pending}명). 원문만 보여 줍니다. 시험 뒤 하이라이트 일괄 처리를 먼저 마쳐야 합니다. ` +
    (mineReady
      ? "계속 실패하는 응시는 그 학생의 답안지에서 [하이라이트 없이 채점 (측정에서 제외)]을 누를 수 있습니다."
      : "이 응시가 계속 실패하면 아래 [하이라이트 없이 채점 (측정에서 제외)]을 누를 수 있습니다."),
  excludeButton: "하이라이트 없이 채점 (측정에서 제외)",
  excludeConfirm: "이 응시는 하이라이트 없이 채점하고, 나눠 채점 비교(측정)에서 뺍니다. 되돌릴 수 없습니다. 뺄까요?",
  excludeErrors: {
    invalid: "요청이 올바르지 않습니다.",
    not_found: ATTEMPT_NOT_FOUND,
    conflict: "지금은 뺄 수 없습니다 (시험이 채점 중이고 응시가 완료이며 답안지를 열기 전에 한 번만). 화면을 새로 고쳐 주세요.",
    ...failTexts("빼지"),
  } as Record<string, string>,
  highlightsExcludedNote: "측정에서 뺀 응시입니다: 하이라이트를 만들지 못해 하이라이트 없이 채점합니다 (나눠 채점 비교에 넣지 않음).",
  translationCheckMissedNote: "번역 확인을 마치지 않음: AI 장애 또는 응시 닫힘으로 이 학생은 번역 확인(뜻 메모)을 (일부라도) 받지 못했습니다. 번역문은 학생이 확인하지 않은 것일 수 있습니다.",
  scoresCsv: "점수 CSV 받기",
  scoresCsvNote: "학번·이름은 채점 완료 뒤에만 들어갑니다. 그 전에는 가명만 있습니다.",

  // 확신 전·후 (구현순서 C-5 2, PRD 8절 교수 판단 변화)
  confidenceTitle: "이 학생이 사람의 몫을 직접 했다는 확신",
  confidenceScale: "1 전혀 아니다 · 3 모르겠다 · 5 매우 그렇다",
  confidenceBeforeNote: "먼저 답안만 보고 적습니다. 적으면 단서(시험 AI 대화, 확인 질문과 답변, 확인 답 일치, 하이라이트)가 열립니다. 한 번 적으면 고칠 수 없습니다.",
  confidenceAfterNote: "단서를 본 뒤 다시 적습니다. 한 번 적으면 고칠 수 없습니다.",
  confidenceRecord: "적기",
  confidenceBefore: (n: number) => `답안만 보고: ${n}`,
  confidenceAfter: (n: number | null) => (n === null ? "단서를 본 뒤: 아직 적지 않음" : `단서를 본 뒤: ${n}`),
  confidenceConfirm: (n: number) => `확신 ${n}(으)로 적을까요? 한 번 적으면 고칠 수 없습니다.`,
  confidenceErrors: {
    invalid: "1부터 5까지 하나를 골라 주세요.",
    not_found: ATTEMPT_NOT_FOUND,
    conflict: "이미 적었거나 지금은 적을 수 없습니다. 화면을 새로 고쳐 주세요.",
    before_first: "답안만 보고 적는 확신을 먼저 적어 주세요.",
    ...failTexts("적지"),
  } as Record<string, string>,
  cluesLocked: "단서는 답안만 보고 확신을 적은 뒤에 열립니다.",
  cluesTitle: "단서",
  aiTurnsTitle: (n: number) => `시험 AI 대화 (${n})`,
  noAiTurns: "시험 AI에게 묻지 않았습니다.",
  aiOutcome: { answered: "답함", refused: "거절", failed: "장애" } as Record<string, string>,
  aiReported: "학생이 거절을 신고함",
  aiReason: "판별 이유",
  followupTitle: "확인 질문",
  followupQuoted: "인용한 답안 문장",
  followupAnswer: "확인 답변",
  noFollowup: "확인 질문이 없습니다.",
  noFollowupAnswer: "(답 없음)",

  // 확인 답 일치 (C-5-4). 백분율로 보이지 않는다. 점수가 아니라 교수 참고다.
  verdictTitle: "확인 답 일치 (교수 참고)",
  verdictNames: { match: "맞음", partial: "일부 맞음", mismatch: "안 맞음", no_answer: "답 없음" } as Record<string, string>,
  verdictTally: (t: { match: number; partial: number; mismatch: number; no_answer: number }) =>
    `맞음 ${t.match} · 일부 맞음 ${t.partial} · 안 맞음 ${t.mismatch} · 답 없음 ${t.no_answer}`,
  verdictUnjudged: (n: number) => `아직 판정 없음 ${n}`,
  verdictNone: "아직 판정하지 않았습니다.",
  verdictNote: "점수가 아닙니다. 확인 답변이 인용한 답안 문장과 맞는지 AI가 본 것입니다.",
  rosterVerdictLabel: "확인 답 일치",
  rosterRefusedLabel: "거절된 질문",
  rosterReportedLabel: "AI 거절 신고",
  rosterDirectAskLabel: "직접 물어볼",
  rosterSignalsLocked: "확신 전",
  rosterSignalsLockedNote: "답안지에서 답안만 보고 확신을 적으면 보입니다.",
  rosterSignalsNote: "신호는 점수에 반영하지 않습니다. 신호가 없는 학생도 똑같이 채점합니다.",

  // 하이라이트 3종과 근거 (C-5-6). 하이라이트는 점수가 아니라 볼 곳을 알려 주는 표시다.
  hlLegendRubric: "기준 관련",
  hlLegendCopiedStrong: "AI 답을 옮김 · 사람의 몫 문장",
  hlLegendCopiedLight: "AI 답을 옮김 · 개념 설명 문장",
  hlLegendMismatch: "확인 답과 어긋남",
  hlLegendFirst: "가장 먼저 볼 문장",
  hlNotMade: "하이라이트: 아직 만들어지지 않음",
  hlNote: "하이라이트는 점수가 아닙니다. 문장을 누르면 근거가 열립니다. 기준 관련은 충족 여부를 뜻하지 않습니다.",
  hlEvidenceTitle: (n: number) => `${n}번째 문장의 근거`,
  hlRubricTitle: "관련된 채점 기준 항목",
  hlCopiedTitle: (n: number) => `옮긴 것으로 보이는 시험 AI 대화 ${n}`,
  hlMismatchTitle: "확인 질문과 답변",
  hlHumanPart: (v: boolean | null) => (v === null ? "" : v ? "사람의 몫(적용·판단) 문장" : "개념 설명 문장"),
  hlClose: "닫기",
  hlNoPages: "관련 위치가 적혀 있지 않습니다.",
  profPage: (n: number) => `${n}쪽`,
  profSection: (n: number) => `${n}절`,
  profCited: (pages: string) => `강의자료 ${pages}`,
  aiTurnNumber: (n: number) => `대화 ${n}`,

  // 직접 물어볼 학생 (FRD 9절). 물어보는 일은 시스템 밖에서 한다.
  directAskTitle: "직접 물어볼 학생",
  directAskNote: "따로 불러 물어볼 학생이면 이유를 골라 체크합니다. 체크와 결과는 한 번 적으면 고칠 수 없습니다.",
  directAskReasons: { followup_mismatch: "확인 답이 안 맞음", translation_doubt: "번역이 의심스러움" } as Record<string, string>,
  directAskMark: "체크",
  directAskMarkConfirm: (reason: string) => `"${reason}"(으)로 체크할까요? 체크는 풀 수 없습니다.`,
  directAskResultPlaceholder: "물어본 결과 한 줄",
  directAskResultSave: "결과 적기",
  directAskResultConfirm: "결과를 적을까요? 한 번 적으면 고칠 수 없습니다.",
  directAskResult: (r: string) => `결과: ${r}`,
  directAskLocked: "끝난 응시에서 체크합니다.",
  directAskErrors: {
    invalid: "결과를 한 줄(200자까지)로 적어 주세요.",
    not_found: ATTEMPT_NOT_FOUND,
    conflict: "이미 적었거나 지금은 적을 수 없습니다. 화면을 새로 고쳐 주세요.",
    ...failTexts("적지"),
  } as Record<string, string>,

  gradingLocked: (examStatus: string, attemptStatus: string) =>
    `점수는 시험이 채점 중이고 응시가 완료일 때 넣습니다. (지금: 시험 ${examStatus}, 응시 ${attemptStatus})`,
};
