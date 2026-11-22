// 시연용 LMS(사이버캠퍼스와 비슷한 환경)의 과목. 실제로는 학교 LMS가 "어느 과목에서 들어왔는지"를 넘겨준다.
// AXAM DB에는 과목이 없어서, 시연용 과목을 여기 고정해 두고 시험 제목에 과목 이름이 들어 있으면 그 과목의 시험으로 본다.
// next/*·server-only에 기대지 않는다.

export type DemoCourse = {
  /** 주소에 쓰는 이름 (/lms/courses/<id>). */
  id: string;
  /** 시험 제목과 맞춰 보는 과목 이름. 띄어쓰기는 무시하고 비교한다. */
  name: string;
  code: string;
  semester: string;
  professor: string;
};

/** 시연 계정이 맡거나 듣는 과목. 교수·학생 모두 이 과목들을 본다. */
export const DEMO_COURSES: readonly DemoCourse[] = [
  { id: "fin-data", name: "재무데이터분석", code: "FIN3021_01", semester: "2026-2", professor: "시범 교수" },
  { id: "bigdata-stat", name: "빅데이터통계", code: "STA2140_02", semester: "2026-2", professor: "시범 교수" },
  { id: "data-mining", name: "데이터마이닝과분석", code: "DSC3310_01", semester: "2026-2", professor: "시범 교수" },
  { id: "econometrics", name: "계량경제학", code: "ECO3105_01", semester: "2026-2", professor: "시범 교수" },
];

export function findCourse(id: string): DemoCourse | null {
  return DEMO_COURSES.find((c) => c.id === id) ?? null;
}

const squash = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** 제목에 과목 이름이 들어 있는 시험만 (띄어쓰기·대소문자 무시). 순서는 받은 그대로. */
export function examsInCourse<T extends { title: string }>(course: DemoCourse, exams: readonly T[]): T[] {
  const name = squash(course.name);
  return exams.filter((e) => squash(e.title).includes(name));
}

/** 과목 화면에서 새 시험을 만들 때 제목 칸에 미리 넣는 글 (이 과목의 시험으로 묶이게). */
export function newExamTitle(course: DemoCourse): string {
  return `${course.name} `;
}
