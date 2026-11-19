// 학생 화면의 버튼·안내 문구 (FRD 10절: 응시 언어로 보여 준다). 문항 내용 번역은 DB(content_translations)에 있다.
// 문구가 답의 실마리가 되지 않게, 안내만 옮긴다.
import type { Database } from "@/lib/supabase/database.types";

export type Lang = Database["public"]["Enums"]["exam_language"];

const ko = {
  appName: "AXAM 시험",
  languageNames: { ko: "한국어", en: "English", zh: "中文" } as Record<Lang, string>,
  chooseLanguageTitle: "응시 언어를 고르세요",
  chooseLanguageBody: "문항·안내·시험 AI 대화·확인 질문이 이 언어로 나옵니다. 답안도 이 언어로 씁니다.",
  chooseLanguageFixed: "고른 뒤에는 바꿀 수 없습니다.",
  guideTitle: "시작 전에 확인하세요",
  durationNote: (minutes: number) => `시험 시간은 ${minutes}분입니다. [시작]을 누르는 순간부터 잽니다. 문항은 시작한 뒤에 보입니다.`,
  question: (n: number) => `문항 ${n}`,
  subquestion: (n: number) => `소문항 ${n}`,
  aiAllowed: "AI가 해도 되는 것",
  aiForbidden: "AI가 하면 안 되는 것",
  aiOff: "이 소문항에서는 시험 AI를 쓸 수 없습니다.",
  aiLimit: (n: number) => `시험 AI 질문은 ${n}번까지 할 수 있습니다.`,
  followupNotice:
    "제출하면 소문항마다 확인 질문 1개에 10분 동안 답합니다. 이때는 AI를 쓸 수 없습니다. 확인 질문 답만으로 점수가 바뀌지 않습니다. 교수가 내 답안과 함께 보고, 더 확인하고 싶으면 따로 묻습니다.",
  refusalNotice:
    "거절된 질문은 질문 횟수에 들어가지 않습니다. 다만 같은 내용을 표현만 바꿔 계속 물으면 우회 시도로 보일 수 있고, 교수도 거절된 횟수를 봅니다.",
  translationCheckNotice: "한국어가 아닌 언어로 응시하면, 확인 질문이 끝난 뒤 번역 확인(뜻 메모)을 거칩니다.",
  startButton: "확인했습니다. 시작",
  remaining: "남은 시간",
  passage: "제시문",
  charCount: (n: number, limit: number) => `${n} / ${limit}자`,
  overLimit: "분량을 넘었습니다. 제출은 되지만 교수 화면에 표시됩니다.",
  saving: "저장 중…",
  saved: "저장됨",
  unsaved: "저장 전",
  saveFailed: "저장하지 못했습니다. 잠시 뒤 다시 시도합니다.",
  timeUp: "시간이 끝났습니다. 더 이상 고칠 수 없습니다.",
  aiComing: "시험 AI 질문 칸은 곧 이 자리에 붙습니다.",
  submitted: "제출되었습니다. 확인 질문을 준비하고 있습니다. 준비되면 이 화면이 바뀝니다.",
  working: "처리 중…",
  retry: "다시 시도",
  submitButton: "제출",
  submitConfirm: "제출하면 답안을 더 고칠 수 없습니다. 제출할까요?",
  submitYes: "제출합니다",
  submitNo: "계속 쓰기",
  submitting: "제출 중…",
  submitFailed: "제출하지 못했습니다. 다시 눌러 주세요.",
  submitSaveFailed: "저장하지 못한 답안이 있어 제출을 멈췄습니다. 글은 이 화면에 그대로 있습니다. 잠시 뒤 다시 눌러 주세요.",
  timeUpSubmitting: "시간이 끝나 제출하고 있습니다…",
};

type Dict = typeof ko;

const en: Dict = {
  appName: "AXAM Exam",
  languageNames: ko.languageNames,
  chooseLanguageTitle: "Choose your exam language",
  chooseLanguageBody:
    "Questions, guidance, the exam AI conversation and follow-up questions will appear in this language. Write your answers in this language too.",
  chooseLanguageFixed: "You cannot change it after choosing.",
  guideTitle: "Before you start",
  durationNote: (minutes) => `The exam lasts ${minutes} minutes, timed from the moment you press [Start]. The questions appear after you start.`,
  question: (n) => `Question ${n}`,
  subquestion: (n) => `Part ${n}`,
  aiAllowed: "What the AI may do",
  aiForbidden: "What the AI may not do",
  aiOff: "The exam AI is not available for this question.",
  aiLimit: (n) => `You can ask the exam AI up to ${n} questions.`,
  followupNotice:
    "After you submit, you will answer one follow-up question per question within 10 minutes, without AI. Your follow-up answers alone do not change your score. The professor reads them together with your answer and asks you separately if more checking is needed.",
  refusalNotice:
    "Refused questions do not count toward your limit. However, asking the same thing again in different words may look like an attempt to get around the rules, and the professor can see how many questions were refused.",
  translationCheckNotice:
    "If you take the exam in a language other than Korean, you will do a translation check (meaning notes) after the follow-up questions.",
  startButton: "I understand. Start",
  remaining: "Time left",
  passage: "Passage",
  charCount: (n, limit) => `${n} / ${limit} characters`,
  overLimit: "You are over the length limit. You can still submit, but the professor will see it.",
  saving: "Saving…",
  saved: "Saved",
  unsaved: "Not saved yet",
  saveFailed: "Could not save. Retrying shortly.",
  timeUp: "Time is up. You can no longer edit.",
  aiComing: "The exam AI box will appear here soon.",
  submitted: "Submitted. Your follow-up questions are being prepared; this screen will change when they are ready.",
  working: "Working…",
  retry: "Try again",
  submitButton: "Submit",
  submitConfirm: "After submitting you cannot edit your answers. Submit now?",
  submitYes: "Submit",
  submitNo: "Keep writing",
  submitting: "Submitting…",
  submitFailed: "Could not submit. Please press again.",
  submitSaveFailed: "Submission stopped because some of your answer has not been saved yet. Your text is still on this screen. Please press again in a moment.",
  timeUpSubmitting: "Time is up. Submitting your answers…",
};

const zh: Dict = {
  appName: "AXAM 考试",
  languageNames: ko.languageNames,
  chooseLanguageTitle: "请选择考试语言",
  chooseLanguageBody: "题目、说明、考试AI对话和确认问题都将以该语言显示。答案也请用该语言书写。",
  chooseLanguageFixed: "选择后不能更改。",
  guideTitle: "开始前请确认",
  durationNote: (minutes) => `考试时间为${minutes}分钟，从按下[开始]的那一刻起计时。题目在开始后显示。`,
  question: (n) => `题目 ${n}`,
  subquestion: (n) => `小题 ${n}`,
  aiAllowed: "AI可以做的",
  aiForbidden: "AI不可以做的",
  aiOff: "本小题不能使用考试AI。",
  aiLimit: (n) => `本小题最多可以向考试AI提问${n}次。`,
  followupNotice:
    "提交后，每个小题需要在10分钟内回答1个确认问题，期间不能使用AI。仅凭确认问题的回答不会改变分数。教授会将其与你的答案一起查看，如需进一步确认会另行询问。",
  refusalNotice: "被拒绝的提问不计入提问次数。但如果只是换个说法反复问同样的内容，可能被视为规避行为，教授也能看到被拒绝的次数。",
  translationCheckNotice: "如果用韩语以外的语言应试，确认问题结束后还需要进行翻译确认（意思备注）。",
  startButton: "我已确认，开始",
  remaining: "剩余时间",
  passage: "材料",
  charCount: (n, limit) => `${n} / ${limit}字`,
  overLimit: "已超出字数限制。仍可提交，但教授页面会显示。",
  saving: "保存中…",
  saved: "已保存",
  unsaved: "尚未保存",
  saveFailed: "保存失败，稍后将自动重试。",
  timeUp: "时间到，不能再修改。",
  aiComing: "考试AI提问栏稍后会出现在这里。",
  submitted: "已提交。正在准备确认问题，准备好后此页面会更新。",
  working: "处理中…",
  retry: "重试",
  submitButton: "提交",
  submitConfirm: "提交后不能再修改答案。确定提交吗？",
  submitYes: "确定提交",
  submitNo: "继续作答",
  submitting: "提交中…",
  submitFailed: "提交失败，请再按一次。",
  submitSaveFailed: "有答案尚未保存，已暂停提交。文字仍保留在此页面上，请稍后再按一次。",
  timeUpSubmitting: "时间到，正在提交答案…",
};

export const dict: Record<Lang, Dict> = { ko, en, zh };
export const t = (lang: Lang | null): Dict => dict[lang ?? "ko"];

/** 입장 화면·세션 문제 안내는 언어를 고르기 전에도 나오므로 세 언어를 함께 쓴다. */
export const entryText = {
  title: "AXAM",
  codeLabel: "응시 코드 · Access code · 考试码",
  enterButton: "들어가기 · Enter · 进入",
  errors: {
    invalid_code: "응시 코드가 맞지 않습니다. · The access code is not valid. · 考试码不正确。",
    exam_closed: "지금은 응시할 수 없는 시험입니다. · This exam is not open now. · 该考试目前不能应试。",
    completed: "이미 끝낸 응시입니다. · You have already finished this exam. · 你已经完成了本次考试。",
  },
  session: {
    no_session: "응시 코드로 다시 들어오세요. · Please enter with your access code again. · 请用考试码重新进入。",
    replaced:
      "같은 응시 코드로 다른 곳에서 들어와 이 화면은 끊겼습니다. 본인이 아니라면 감독에게 알리세요. · This screen was disconnected because someone entered with the same code elsewhere. If it was not you, tell the proctor. · 有人在别处用同一考试码进入，此页面已断开。如果不是你本人，请告知监考老师。",
    exam_closed: "시험이 닫혔습니다. · The exam is closed. · 考试已关闭。",
  },
  backToEntry: "입장 화면으로 · Back to entry · 返回入口",
};
