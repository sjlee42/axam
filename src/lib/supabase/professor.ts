import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { createDemoDb } from "../demo/client";
import { demoActive } from "../demo/config";
import type { Database } from "./database.types";

// 교수 로그인 정보로 읽는 클라이언트 (공개 열쇠 + 로그인 쿠키). RLS가 "자기 시험만"을 지킨다.
// 교수 화면의 읽기는 이 클라이언트로만 한다. 요청마다 새로 만든다.
// 로그인 세션 갱신은 proxy.ts(Next 16에서 middleware.ts의 새 이름)가 맡는다.
export async function createProfessorClient() {
  // 공개 데모(열쇠 없음)·녹화 때는 녹화본 클라이언트 (demo/config.ts). 타입은 로그인 클라이언트로 둔다.
  if (demoActive()) return createDemoDb() as unknown as ReturnType<typeof createServerClient<Database>>;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set");
  }
  const cookieStore = await cookies();
  return createServerClient<Database>(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // 서버 컴포넌트에서는 쿠키를 쓸 수 없다. 세션 갱신은 proxy.ts가 한다.
        }
      },
    },
  });
}

export type ProfessorClient = Awaited<ReturnType<typeof createProfessorClient>>;
