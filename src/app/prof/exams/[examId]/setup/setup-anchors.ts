// 문항 설정 화면의 목차(setup-outline.tsx)가 건너뛰는 칸의 id. 칸을 그리는 쪽과 목차가 같은 값을 쓴다.
export const SETUP_ANCHORS = {
  status: "setup-status",
  languages: "setup-languages",
  sequence: "setup-sequence",
  translations: "setup-translations",
  materials: "setup-materials",
  basics: "setup-basics",
  missing: "setup-missing",
} as const;

/** 문항·소문항 칸의 id. 폼의 key(저장 전에도 바뀌지 않는다)로 만든다. */
export const itemAnchor = (key: string): string => `setup-${key}`;
