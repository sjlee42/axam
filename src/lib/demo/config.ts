// 읽기 전용 데모 (2026 가천 AX 챌린지 본선이 끝난 뒤 공개용).
// 배포에서 Supabase·Claude 열쇠를 모두 지웠다. 그래서 Supabase 주소가 없으면 데모 모드로 돈다:
//   - Supabase로 가는 요청은 녹화본(fixture.json)에서 돌려주고, 저장 요청은 막는다 (demo/fetch.ts).
//   - 로그인 대신 첫 화면에서 [교수]·[학생]을 고르면 그 역할 쿠키로 들어간다.
// 녹화: 로컬(.env.local 있음)에서 AXAM_DEMO_RECORD=1로 띄우고 데모 화면을 돌면 읽기 응답만 .demo/recording.json에 쌓인다.
//   쓰기 요청은 녹화 중에도 실제 DB로 보내지 않는다. scripts/demo_fixture.ts가 녹화본을 fixture.json으로 옮긴다.

/** 데모로 보여 주는 시험: 가상 학생 10명(테스트 계정)이 응시한 노동경제학 시험 (팀이 새로 쓴 가상 문항, 강의자료 없음). */
export const DEMO_EXAM_ID = 34;
export const DEMO_EXAM_TITLE = "노동경제학 데모 시험 (가상 학생)";
/** 학생 화면으로 보여 주는 응시. 끝난 응시를 "응시 중"으로 바꿔 보여 준다. */
export const DEMO_ATTEMPT_ID = 80;
/** 데모에서 뺀 응시: 하이라이트를 만들지 않은 채 끝나 시험 전체가 "채점 준비 안 됨"으로 막힌다. DB에 새로 만들지 않고 숨긴다. */
export const DEMO_HIDDEN_ATTEMPT_IDS: readonly number[] = [78];
/** 데모 시험을 만든 교수 (녹화 때 교수 읽기가 이 교수의 것으로 돈다). */
export const DEMO_PROFESSOR_ID = "1a8c4152-dc97-4954-9878-7378ef51727e";
export const DEMO_PROFESSOR_NAME = "데모 교수";
export const DEMO_STUDENT = { name: "데모 학생", studentNo: "202600000" } as const;

export const DEMO_ROLE_COOKIE = "axam_demo_role";
export type DemoRole = "professor" | "student";

/** 배포처럼 Supabase 주소가 없으면 데모. */
export function isDemo(): boolean {
  return !process.env.NEXT_PUBLIC_SUPABASE_URL;
}

/** 로컬에서 실제 DB를 읽어 녹화하는 중. */
export function isRecording(): boolean {
  return !isDemo() && process.env.AXAM_DEMO_RECORD === "1";
}

/** 데모 화면 흐름(역할 쿠키로 들어가기)을 쓰는가: 데모이거나 녹화 중. */
export function demoActive(): boolean {
  return isDemo() || isRecording();
}

export function parseDemoRole(value: string | undefined): DemoRole | null {
  return value === "professor" || value === "student" ? value : null;
}
