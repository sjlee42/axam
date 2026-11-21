import type { ExamStatus } from "@/lib/db-enums";
import type { EnterFailure } from "@/lib/student/session-core";

// 시연용 LMS(사이버캠퍼스와 비슷한 환경) 화면의 글. 학교 이름·로고는 쓰지 않는다.
export const lmsText = {
  brand: "e-Campus",
  demoChip: "AXAM 시연 환경",
  // 로그인
  loginHeading: "Log in",
  loginWelcome: "e-Campus에 오신 것을 환영합니다",
  loginTagline: "강의실 안에서 바로 보는 AI 허용 서술형 시험",
  loginIntro: "과목에 들어가 학습활동의 '시험'을 누르면, 교수는 시험을 만들고 채점하고 학생은 응시합니다.",
  emailPlaceholder: "이메일",
  passwordPlaceholder: "비밀번호",
  emailLabel: "이메일",
  passwordLabel: "비밀번호",
  loginButton: "로그인",
  loginNote: "시연용 환경입니다. 학교 사이버캠퍼스 계정이 아니라 AXAM 시연 계정으로 들어옵니다.",
  loginErrors: {
    invalid: "이메일과 비밀번호를 넣어 주세요.",
    failed: "이메일 또는 비밀번호가 맞지 않습니다.",
  },
  logout: "로그아웃",
  roles: { professor: "교수", student: "학생" },
  // 왼쪽 아이콘 줄 (시연에서는 눌러도 아무 일이 없다)
  rail: ["My Page", "교과과정", "비교과", "Tips", "매뉴얼", "이용안내"],
  deadHint: "시연에서는 쓰지 않는 메뉴입니다.",
  // 대시보드
  myPage: "My Page",
  myPageMenu: ["Dashboard", "파일 관리", "진행강좌 공지", "개인정보 수정"],
  coursesTitle: "강좌 전체보기",
  coursesHint: "강좌를 누르면 강의실로 들어갑니다.",
  courseKind: "교과 과정",
  // 과목 메뉴
  courseMenu: {
    info: "강의정보",
    grades: "성적/출석관리",
    gradesSub: ["학습진도현황", "성적부"],
    notify: "수강생 알림",
    etc: "기타 관리",
    activities: "학습활동",
    board: "게시판",
    assignment: "과제",
    exam: "시험",
    video: "동영상",
    advanced: "고급 설정",
  },
  welcome: (name: string, code: string) => `${name} (${code})에 오신 것을 환영합니다.`,
  menuOpen: "과목 메뉴 펼치기",
  menuClose: "과목 메뉴 접기",
  overviewTitle: "강좌 개요",
  overviewTiles: ["과목공지", "질의응답", "강의자료"],
  // 시험 (교수)
  examTitle: "시험",
  examColTitle: "제목",
  examColCode: "응시 코드",
  examColAction: "지금 할 일",
  examColDelete: "삭제",
  noExams: "이 과목에 만든 시험이 없습니다. 아래에서 새 시험을 만드세요.",
  newExamTitle: "새 시험 만들기",
  newExamHint: "제목에 과목 이름이 들어 있어야 이 과목의 시험으로 보입니다.",
  actions: {
    draft: "문항 쓰기",
    checking: "AI 점검하기",
    ready: "응시 열기",
    open: "응시 보기",
    grading: "채점하기",
    graded: "점수 보기",
  } satisfies Record<ExamStatus, string>,
  // 시험 (학생)
  codeTitle: "응시 코드 입력",
  codeHint: "교수님이 알려 준 응시 코드를 넣으면 시험 화면으로 들어갑니다.",
  codeLabel: "응시 코드",
  codeButton: "시험 입장",
  studentAs: (name: string, no: string) => `${name} (${no}) 이름으로 응시합니다.`,
  enterErrors: {
    invalid_student: "학생 계정 정보(학번·이름)가 맞지 않습니다. 조교에게 알려 주세요.",
    invalid_exam: "응시 코드가 맞지 않습니다.",
    exam_closed: "지금은 응시할 수 없는 시험입니다.",
    completed: "이미 끝낸 응시입니다.",
    name_mismatch: "이 학번으로 다른 이름이 이미 들어와 있습니다. 감독에게 알려 주세요.",
  } satisfies Record<EnterFailure, string>,
  notStudent: "학생 계정으로 들어와야 응시할 수 있습니다.",
  courseNotFound: "찾을 수 없는 강좌입니다.",
  // 교수 시험 화면을 LMS 틀로 감쌀 때 (prof/exams/[examId]/layout.tsx)
  backToCourseExams: "← 이 과목 시험 목록",
  pathLabel: "지금 있는 곳",
};
