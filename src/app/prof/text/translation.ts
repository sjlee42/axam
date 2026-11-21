import { ATTEMPT_NOT_FOUND, BAD_REQUEST, EXAM_NOT_FOUND, failTexts } from "./common";

export const translationText = {
  // 응시 언어 (exams.foreign_languages): 한국어는 늘 내놓고, 영어·중국어는 교수가 켠다
  examLanguagesTitle: "응시 언어",
  examLanguagesNote: "학생이 입장해 고를 수 있는 언어입니다. 켠 언어만 문항 번역을 만들고, 그 번역이 다 있어야 [응시 열기]를 할 수 있습니다.",
  examLanguagesKorean: "한국어 (늘 켜짐)",
  examLanguagesKoreanOnly: "영어·중국어를 모두 껐습니다. 학생은 한국어로만 응시하고 문항 번역은 필요 없습니다.",
  examLanguagesLocked: "응시를 연 뒤에는 응시 언어를 바꿀 수 없습니다.",
  examLanguagesSaving: "저장하는 중…",
  examLanguagesErrors: {
    invalid: BAD_REQUEST,
    not_found: EXAM_NOT_FOUND,
    locked: "응시를 연 뒤에는 응시 언어를 바꿀 수 없습니다.",
    ...failTexts("응시 언어를 저장하지"),
  },

  // 문항 번역 (준비 완료)
  translationsTitle: "문항 번역",
  translationsNote:
    "외국어로 응시하는 학생이 볼 제시문·질문·AI 범위 안내·공통 확인 질문을 AI가 옮깁니다. 모든 학생이 같은 번역을 봅니다. 켠 응시 언어의 번역이 다 있어야 [응시 열기]를 할 수 있습니다.",
  /** 켠 응시 언어마다 빠진 번역 수. */
  translationsMissing: (rows: { name: string; count: number }[]) =>
    rows.every((r) => r.count === 0)
      ? `${rows.map((r) => r.name).join("·")} 번역이 모두 있습니다.`
      : `빠진 번역: ${rows.map((r) => `${r.name} ${r.count}개`).join(" · ")}`,
  translationsButton: "번역 만들기",
  translationsChooseLabel: "이번에 옮길 언어",
  translationsLanguageState: (missing: number) => (missing === 0 ? "다 있음" : `빠진 번역 ${missing}개`),
  translationsNoneChosen: "옮길 언어를 하나 이상 켜 주세요.",
  translationsWorking: "옮기는 중입니다 (30초쯤, 개념어 대응표를 처음 만들 때는 2분쯤 걸립니다)…",
  /** 고른 언어만 적는다. */
  translationsDone: (added: { name: string; count: number }[], terms: number) =>
    `번역을 넣었습니다 (${added.map((a) => `${a.name} ${a.count}개`).join(" · ")}, 개념어 대응표 ${terms}줄).`,
  glossaryTitle: "개념어 대응표",
  glossaryNote:
    "[번역 만들기]가 강의자료에서 한 번 뽑아 두고 문항 번역·답안 번역·역번역이 모두 이 표를 씁니다. 다시 뽑지 않습니다. 영어가 자료에 적힌 것이 아니라 AI가 붙인 줄(AI)부터 읽어 보세요.",
  glossaryNone: "아직 만들지 않았습니다. [번역 만들기]를 누르면 먼저 만듭니다.",
  glossaryCount: (n: number) => (n === 0 ? "대응표가 비어 있습니다 (강의자료가 없거나 개념어를 찾지 못함)." : `${n}줄`),
  glossaryHead: { ko: "한국어", variants: "다른 표기", en: "영어", source: "영어 출처", zh: "중국어", page: "위치" },
  glossaryFromMaterial: (fromMaterial: boolean) => (fromMaterial ? "자료" : "AI"),
  translationsErrors: {
    invalid: BAD_REQUEST,
    not_found: EXAM_NOT_FOUND,
    not_ready: "준비 완료 상태에서만 번역을 만듭니다.",
    no_content: "옮길 문항이 없습니다.",
    glossary_failed: "강의자료에서 개념어 대응표를 만들지 못했습니다. 다시 눌러 주세요 (대응표 없이는 문항을 옮기지 않습니다).",
    failed: (langs: string) => `${langs} 번역을 만들지 못했습니다. 다시 눌러 주세요 (이미 만든 번역은 그대로 둡니다).`,
    ...failTexts("번역을 만들지"),
  },

  // 답안지의 번역
  sheetTranslationTitle: "원문 · AI 번역 (한국어)",
  sheetOriginal: "원문",
  sheetKo: "AI 번역",
  sheetNoKo: "번역 없음",
  sheetNoSentences: "나눈 문장이 없습니다. 위 원문을 보세요.",
  sheetFollowupTranslation: "확인 답변 원문 · AI 번역",
  sheetCheck: (agrees: boolean | null) =>
    agrees === null ? "번역 확인: 뜻이 달라졌을 수 있음 (학생이 답하지 않음)" : agrees ? "번역 확인: 뜻이 달라졌을 수 있음 → 학생: 내 뜻과 같다" : "번역 확인: 뜻이 달라졌을 수 있음 → 학생: 내 뜻과 다르다",
  sheetCheckBack: "역번역 (학생이 본 글)",
  sheetCheckMemo: "학생 메모",
  sheetCheckMemoKo: "메모 번역",
  sheetTerms: "개념어 대응 (학생이 쓴 말 → 강의자료 용어)",
  sheetMissing: (n: number) => `번역이 없는 문장이 ${n}개 있습니다.`,
  sheetTranslateButton: "번역 만들기",
  sheetTranslateWorking: "옮기는 중입니다 (30초쯤 걸립니다)…",
  sheetTranslateDone: (n: number, failed: number) => (failed > 0 ? `${n}문장을 옮겼고 ${failed}칸은 실패했습니다. 다시 눌러 주세요.` : `${n}문장을 옮겼습니다.`),
  sheetRetranslateButton: "다시 번역",
  sheetRetranslateWorking: "옮기는 중…",
  sheetEarlierKo: "앞 번역",
  sheetRetranslatedKo: "다시 번역",
  sheetRetranslateDoubt: "그래도 애매하면",
  sheetRetranslateDoubtLink: "직접 물어볼 학생 → 번역이 의심스러움",
  sheetRetranslateErrors: {
    not_found: "이 문장을 찾을 수 없습니다.",
    not_completed: "끝난 응시만 다시 번역합니다.",
    no_translation: "아직 번역이 없습니다. 먼저 [번역 만들기]를 눌러 주세요.",
    already: "이미 다시 번역한 문장입니다.",
    failed: "다시 번역하지 못했습니다. 다시 눌러 주세요.",
    ...failTexts("다시 번역하지"),
  } as Record<string, string>,
  sheetTranslateErrors: {
    not_found: ATTEMPT_NOT_FOUND,
    not_completed: "끝난 응시만 번역을 만듭니다 (번역 확인 중이면 학생 화면이 만듭니다).",
    ...failTexts("번역을 만들지"),
  },
};
