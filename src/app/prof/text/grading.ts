import { ATTEMPT_NOT_FOUND, EXAM_NOT_FOUND, failTexts, NOT_LOGGED_IN, SAVE_FAILED } from "./common";

/** 답안지: 점수, 하이라이트, 단서, 확인 답 일치, 직접 물어볼 학생. */
export const gradingText = {
  /** 소문항 순서대로 풀기에서 학생이 [이 소문항 내기]를 누른 때 (시작 후 분). 시작 시각을 모르면 "낸 시각"만. */
  lockedAt: (minutes: number | null) => (minutes === null ? "낸 시각" : `낸 시각 · 시작 후 ${minutes}분`),
  scoreLabel: (max: number) => `점수 (0 ~ ${max})`,
  memoLabel: "메모",
  // 답안지 오른쪽 점수 칸 (소문항마다 한 줄)
  gradingPanelTitle: "점수",
  gradingPanelNote: "하이라이트·확인 답 일치는 참고입니다. 점수는 직접 넣습니다.",
  gradingShortcutHint: "단축키: J/K·1~9 소문항 · [/] 학생 · Ctrl+Enter 저장·다음",
  viewModeLabel: "소문항 보기 방식",
  viewModeAll: "전체 보기",
  viewModeSingle: "한 소문항씩",
  viewModeAllHint: "단축키 J/K(또는 1~9)로 소문항, [/]로 학생을 옮길 수 있습니다.",
  subquestionTabsLabel: "소문항 선택",
  prevSubquestion: "← 이전 소문항",
  nextSubquestion: "다음 소문항 →",
  memoToggle: "메모",
  saveScores: "저장",
  saveAndNextUnscored: "저장하고 다음 미채점 학생 →",
  saveAndToRoster: "저장하고 학생 목록으로",
  blankScores: (labels: string[]) => `점수를 넣지 않은 소문항: ${labels.join(", ")}`,
  scoresFailed: "저장하지 못한 칸이 있습니다. 그 칸을 확인해 주세요.",
  noScoreChanges: "바뀐 점수가 없습니다.",
  saved: "저장함",
  unsaved: "저장 안 됨",
  currentScore: (p: number) => `지금 점수 ${p}점`,
  scoreHistory: "이전 점수",
  scoreErrors: {
    not_found: "이 답안을 찾을 수 없습니다.",
    conflict: "지금은 점수를 넣을 수 없습니다 (시험이 채점 중이고 응시가 완료일 때만).",
    invalid: "점수는 0부터 배점 합까지, 소수 한 자리까지 넣을 수 있습니다.",
    highlights_pending: "하이라이트가 아직 다 만들어지지 않아 점수를 넣을 수 없습니다. 화면을 새로 고쳐 주세요.",
    /** 요청 모양이 틀렸거나 여러 응시의 칸이 섞였다 (화면이 보내지 않는 요청). 일반 저장 실패로 알린다. */
    bad_request: SAVE_FAILED,
    not_logged_in: NOT_LOGGED_IN,
    error: SAVE_FAILED,
  },
  // 하이라이트 준비 (보안 점검 중요 7): 다 준비되기 전에는 채점을 시작하지 않는다
  highlightsPendingNote: (pending: number, mineReady: boolean) =>
    `하이라이트가 덜 만들어져 채점할 수 없습니다 (준비 안 된 응시 ${pending}명). 학생 목록에서 [하이라이트 만들기]를 눌러 주세요.` +
    (mineReady ? "" : " 이 응시만 계속 실패하면 [하이라이트 없이 채점]을 누릅니다."),
  // 학생 목록의 [하이라이트 만들기] (after-exam-run-core): 끝난 응시마다 채점 기준에 맞춘 하이라이트와 확인 답 일치
  afterExamTitle: "하이라이트 만들기",
  afterExamNote: (pending: number) =>
    `끝난 응시 ${pending}명의 하이라이트나 확인 답 일치가 아직 없습니다. 답안 문장을 채점 기준 항목에 맞춰 나누고, 시험 AI 답변을 옮긴 문장과 확인 답 일치를 표시합니다. 점수는 매기지 않습니다. 채점 중에는 모두 만들어야 답안지를 열 수 있습니다.`,
  afterExamButton: "하이라이트 만들기",
  afterExamWorking: "만드는 중… 응시 하나에 수십 초 걸립니다. 이 화면을 닫지 마세요.",
  afterExamDone: (r: { attempts: number; highlights: { done: number; failed: number }; verdicts: { done: number; failed: number }; errors: number }) => {
    const failed = r.highlights.failed + r.verdicts.failed + r.errors;
    const made = `응시 ${r.attempts}명: 하이라이트 ${r.highlights.done}칸, 확인 답 일치 ${r.verdicts.done}개를 만들었습니다.`;
    return failed > 0 ? `${made} 실패 ${failed}건은 다시 누르면 그것만 다시 합니다.` : made;
  },
  afterExamErrors: {
    invalid: "요청이 올바르지 않습니다.",
    not_found: EXAM_NOT_FOUND,
    not_now: "하이라이트는 시험이 응시 중이거나 채점 중일 때 만듭니다.",
    ...failTexts("만들지"),
  } as Record<string, string>,
  excludeButton: "하이라이트 없이 채점",
  excludeConfirm: "이 응시는 하이라이트 없이 채점합니다. 되돌릴 수 없습니다. 하이라이트 없이 채점할까요?",
  excludeErrors: {
    invalid: "요청이 올바르지 않습니다.",
    not_found: ATTEMPT_NOT_FOUND,
    conflict: "지금은 뺄 수 없습니다 (시험이 채점 중이고 응시가 완료이며 답안지를 열기 전에 한 번만). 화면을 새로 고쳐 주세요.",
    ...failTexts("빼지"),
  } as Record<string, string>,
  highlightsExcludedNote: "하이라이트를 만들지 못해 하이라이트 없이 채점하는 응시입니다.",
  translationCheckMissedNote: "번역 확인을 마치지 않음: AI 장애 또는 응시 닫힘으로 이 학생은 번역 확인(뜻 메모)을 (일부라도) 받지 못했습니다. 번역문은 학생이 확인하지 않은 것일 수 있습니다.",
  // 점수 CSV
  scoresCsv: "점수 CSV 받기",
  scoresCsvNote: "학번·이름은 채점 완료 뒤에만 들어갑니다. 그 전에는 가명만 있습니다.",

  cluesTitle: "단서",
  aiTurnsTitle: (n: number) => `시험 AI 대화 (${n})`,
  noAiTurns: "시험 AI 대화 없음",
  aiOutcome: { answered: "답함", refused: "거절", failed: "실패" } as Record<string, string>,
  /** 접힌 AI 대화의 제목: '시험 AI 대화 · 질문 3 · 답함 2 · 거절 1' (+ 실패가 있으면 ' · 실패 1'). */
  aiTurnsSummary: (t: { total: number; answered: number; refused: number; failed: number }) =>
    `시험 AI 대화 · 질문 ${t.total} · 답함 ${t.answered} · 거절 ${t.refused}${t.failed > 0 ? ` · 실패 ${t.failed}` : ""}`,
  aiStudentAt: (minutes: number | null) => (minutes === null ? "학생" : `학생 · 시작 후 ${minutes}분`),
  aiReplyLabel: "시험 AI",
  aiDetails: "판별 이유·근거 위치",
  aiReported: "학생이 거절을 신고함",
  aiReason: "판별 이유",
  followupTitle: "확인 질문",
  followupQuoted: "인용한 답안 문장",
  followupAnswer: "확인 답변",
  noFollowupAnswer: "(답 없음)",
  // 회차 응시 (시험 전체 3회, 11.25부터)
  followupRoundsTitle: "확인 질문 (시험 전체)",
  followupRoundLabel: (n: number) => `${n}회`,
  followupRoundCommon: "공통 질문 (인용한 문장 없음)",
  followupRoundsVerdictPending: "아직 판정하지 않았습니다. 학생 목록에서 [하이라이트 만들기]를 누르면 판정합니다.",
  followupRoundsMismatch: (verdict: string, rounds: number[]) =>
    `${verdict === "mismatch" ? "어긋난 회차" : "맞지 않은 회차"}: ${rounds.map((n) => `${n}회차`).join(", ")}`,
  followupRoundsJump: "확인 질문 전체 보기",
  followupRoundsGoTo: "답안에서 보기",

  // 확인 답 일치. 백분율로 보이지 않는다. 점수가 아니라 교수 참고다 (점수 칸 머리 gradingPanelNote에 한 번 적는다).
  verdictTitle: "확인 답 일치",
  verdictNames: { match: "맞음", partial: "일부 맞음", mismatch: "안 맞음", no_answer: "답 없음" } as Record<string, string>,
  verdictUnjudged: (n: number) => `아직 판정 없음 ${n}`,
  verdictNone: "아직 판정하지 않았습니다.",
  rosterRoundsUnjudged: "아직 판정 없음",
  rosterRefusedLabel: "거절 질문",
  rosterReportedLabel: "거절 신고",
  rosterPasteLabel: "붙여넣기",
  rosterAwayLabel: "창 벗어남",
  /** 배지에 넣는 짧은 이름 (예전 응시의 네 칸 '맞음 3 / 일부 2 / …'). '일부'는 title로 '일부 맞음'. */
  verdictShort: { match: "맞음", partial: "일부", mismatch: "안 맞음", no_answer: "답 없음" } as Record<string, string>,
  rosterDirectAskLabel: "직접 물어볼",

  // 하이라이트 3종과 근거. 하이라이트는 점수가 아니라 볼 곳을 알려 주는 표시다.
  legendTitle: "하이라이트",
  hlLegendCopiedStrong: "AI 답을 옮김 · 사람의 몫 문장",
  hlLegendCopiedLight: "AI 답을 옮김 · 개념 설명 문장",
  hlLegendMismatch: "확인 답과 어긋남",
  hlLegendFirst: "가장 먼저 볼 문장",
  hlNotMade: "하이라이트: 아직 만들어지지 않음",
  hlHide: "하이라이트 끄기",
  hlShow: "하이라이트 켜기",
  hlOffNote: "하이라이트를 껐습니다. 칠하지 않은 원문입니다.",
  hlClickHint: "눌러서 근거 보기",
  hlInteractHint: "표시된 문장을 누르면 바로 아래에 근거가 열립니다.",
  rubricHint: "눌러서 해당 문장 보기",
  rubricHits: (n: number) => `해당 문장 ${n}개`,
  rubricNoHits: "해당 문장 없음",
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

  // 직접 물어볼 학생. 물어보는 일은 시스템 밖에서 한다.
  directAskTitle: "직접 물어볼 학생",
  directAskReasons: { followup_mismatch: "확인 답이 안 맞음", translation_doubt: "번역이 의심스러움" } as Record<string, string>,
  directAskMark: "체크",
  directAskMarkConfirm: (reason: string) => `"${reason}"(으)로 체크할까요? 체크는 풀 수 없습니다.`,
  directAskResultPlaceholder: "물어본 결과 한 줄",
  directAskResultSave: "결과 적기",
  directAskResultConfirm: "결과를 적을까요? 한 번 적으면 고칠 수 없습니다.",
  directAskResult: (r: string) => `결과: ${r}`,
  directAskRoundsHint: (verdict: string, rounds: number[]) =>
    `확인 답 일치: ${verdict}${rounds.length > 0 ? ` (${rounds.map((n) => `${n}회차`).join(", ")})` : ""}`,
  directAskLocked: "끝난 응시에서 체크합니다.",
  /** 점수 칸 아래 한 줄: 체크한 이유 (없으면 '없음'). 누르면 맨 아래 직접 물어볼 학생 칸으로. */
  directAskSummary: (reasons: string[]) => `직접 물어볼 학생: ${reasons.length > 0 ? reasons.join(", ") : "없음"}`,
  directAskErrors: {
    invalid: "결과를 한 줄(200자까지)로 적어 주세요.",
    not_found: ATTEMPT_NOT_FOUND,
    conflict: "이미 적었거나 지금은 적을 수 없습니다. 화면을 새로 고쳐 주세요.",
    ...failTexts("적지"),
  } as Record<string, string>,

  // 응시 요약 카드 (3-A). 기록 숫자는 0도 같은 모양으로 적는다.
  summaryTitle: "응시 요약",
  summaryTime: (from: string, to: string | null, minutes: number | null) => (to ? `응시 ${from}~${to} (${minutes}분)` : `응시 시작 ${from}`),
  summaryTimeUp: "시간 끝 자동 제출",
  summaryAway: (n: number, ms: number) => `창 벗어남 ${n}회 · 합계 ${ms > 0 && ms < 60_000 ? "1분 미만" : `${Math.round(ms / 60_000)}분`}`,
  summaryCols: { sub: "소문항", ai: "AI 질문 (답함·거절)", copied: "옮긴 문장 (사람의 몫)", paste: "붙여넣기", away: "창 벗어남" },
  summaryAi: (a: { answered: number; refused: number; failed: number }) =>
    `${a.answered + a.refused + a.failed} (${a.answered}·${a.refused})${a.failed > 0 ? ` · 실패 ${a.failed}` : ""}`,
  summaryCopied: (n: number, human: number) => `${n} (${human})`,
  // 작성 과정 (3-D)
  processTitle: (pastes: number, away: number) => `작성 과정 · 붙여넣기 ${pastes} · 창 벗어남 ${away}`,
  processMinutes: (from: number | null, to: number | null) => (from === null ? "—" : to === null || to === from ? `${from}분` : `${from}~${to}분`),
  processOpened: "소문항 열림",
  processWrite: (delta: number) => `작성 (${delta >= 0 ? "+" : "−"}${Math.abs(delta)}자)`,
  processPaste: "붙여넣기",
  processPasteMore: "…",
  processAi: (outcome: string) => `AI 질문 (${({ answered: "답함", refused: "거절", failed: "실패" } as Record<string, string>)[outcome] ?? outcome})`,
  processAway: (returned: boolean) => (returned ? "창 벗어남 ~ 돌아옴" : "창 벗어남 (돌아옴 기록 없음)"),
  processSubmitted: "낸 시각",
  processEmpty: "기록이 없습니다.",
  // 답안지 사이 이동 (가명 순). left: 미채점 수 (이 학생 포함). 채점 중이 아니면 null (세지 않는다).
  prevStudent: "← 이전 학생",
  nextStudent: "다음 학생 →",
  studentPosition: (i: number, n: number, left: number | null) =>
    left === null ? `${i} / ${n}` : left > 0 ? `${i} / ${n} · 미채점 ${left}명` : `${i} / ${n} · 모두 채점했습니다`,
  // 학생 목록의 주 버튼 (채점 중)
  rosterGradeNext: (n: number) => `다음 미채점 학생 채점하기 (${n}명 남음)`,
  rosterAllScored: "모두 채점했습니다",
  unsavedScoreConfirm: "저장하지 않은 점수가 있습니다. 이 답안지에 남겨 두고 이동할까요?",

  gradingLocked: (examStatus: string, attemptStatus: string) =>
    `점수는 시험이 채점 중이고 응시가 완료일 때 넣습니다. (지금: 시험 ${examStatus}, 응시 ${attemptStatus})`,
};
