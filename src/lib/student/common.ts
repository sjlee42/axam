import type { MaterialUnit } from "../exam-ai/materials";

// 학생 모듈 여러 곳이 같이 지키는 작은 규칙. 따로 쓰면 한쪽만 고쳐지는 일이 생겨서 여기 하나로 둔다.

/** 순서 값으로, 같으면 id로 (데이터구조: 순서가 같으면 id 순). */
export const byPosition = (a: { position: number; id: number }, b: { position: number; id: number }) =>
  a.position - b.position || a.id - b.id;

/** 강의자료의 보이는 이름: 파일 이름에서 확장자(.pdf·.md·.html·.ipynb)를 뗀 것. 시험 AI에게 주는 제목과 학생 화면·답안지의 인용 표시가 같은 이름을 쓴다. */
export const materialTitle = (fileName: string) => fileName.replace(/\.(pdf|md|html|ipynb)$/i, "");

/** 인용 단위: pdf는 쪽, md·html·ipynb는 절 (materials.source_type). 모르는 값은 쪽으로 본다 (DB check가 pdf·md·html·ipynb만 받는다). */
const SECTION_SOURCE_TYPES: readonly string[] = ["md", "html", "ipynb"];
export const materialUnit = (sourceType: string): MaterialUnit => (SECTION_SOURCE_TYPES.includes(sourceType) ? "section" : "page");

/** 질문 횟수에 드는 대화 수. 답을 받은 질문(answered)만 센다. 거절·장애는 들지 않는다 (FRD 8절). */
export const countAnswered = (turns: readonly { outcome: string }[]) => turns.filter((t) => t.outcome === "answered").length;
