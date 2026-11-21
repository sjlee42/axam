// 서버 열쇠 클라이언트의 타입. 교수 로그인 클라이언트를 서버 열쇠가 필요한 함수에 잘못 넘기면 컴파일이 막힌다.
// 타입만 둔다 (admin.ts는 server-only라 순수 파일·스크립트가 부를 수 없다). 값은 admin.ts·scripts/lib/common.ts만 만든다.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "./database.types";

declare const ADMIN_DB: unique symbol;

export type AdminDb = SupabaseClient<Database> & { readonly [ADMIN_DB]: true };
