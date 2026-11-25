// 시험 AI 예시 질문. 화면(ai-panel)과 떼어 두어 테스트한다.
import type { t } from "./i18n";

type Text = ReturnType<typeof t>;

/** 예시 질문은 이만큼까지. */
const MAX_EXAMPLES = 3;

/**
 * 예시 질문: 그 소문항 묶음의 '해도 되는 것'(규칙표 문구) 중 아는 항목만 질문 틀로 바꾼다. 빈자리(○○)는 학생이 채운다.
 * 강의자료가 없으면 '자료 어디에 있어?'는 답할 수 없으니 넣지 않는다. 모르는 항목은 건너뛴다 (규칙표가 바뀌어도 깨지지 않게).
 */
export function exampleQuestions(allowed: string[], hasMaterials: boolean, text: Text): string[] {
  const term = text.aiExampleTerm;
  const out: string[] = [];
  for (const item of allowed) {
    if (item.startsWith("개념의 정의")) out.push(text.aiExamples.concept(term));
    else if (item.startsWith("근거 자료 위치") && hasMaterials) out.push(text.aiExamples.location(term));
    else if (item.startsWith("제시문과 관계없는 일반 예시")) out.push(text.aiExamples.general(term));
    else if (item.startsWith("아이디어 여러 개 나열")) out.push(text.aiExamples.ideas(term));
  }
  return out.slice(0, MAX_EXAMPLES);
}
