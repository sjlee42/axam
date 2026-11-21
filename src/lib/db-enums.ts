import type { Database } from "./supabase/database.types";

// DB 열거형 별칭 (한 곳에서만 정한다). 순수 파일도 부를 수 있게 타입만 두고 상대 경로로 부른다.

type Enums = Database["public"]["Enums"];

export type ExamStatus = Enums["exam_status"];
export type AttemptStatus = Enums["attempt_status"];
export type ExamLanguage = Enums["exam_language"];
export type Bundle = Enums["bundle"];
export type FollowupKind = Enums["followup_kind"];
