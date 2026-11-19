import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// 교수 화면(/prof)의 로그인 세션 갱신 (Next 16에서 middleware.ts의 새 이름). 학생 화면에는 걸지 않는다 (학생은 계정이 없다).
// 여기서는 세션을 새로 고치고, 로그인 안 됐으면 로그인 화면으로 보내기만 한다. 교수인지는 화면마다 requireProfessor()가 다시 본다
// (서버 액션은 그 화면 경로로 가는 POST라 proxy를 믿지 않는다).
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
      },
    },
  });
  // createServerClient와 getClaims 사이에 다른 일을 넣지 않는다 (갱신된 쿠키가 응답에 실려야 한다).
  const { data } = await supabase.auth.getClaims();

  // 서버 액션(POST, next-action 헤더)은 보내지 않는다: 액션이 스스로 로그인을 확인하고 "로그인 끊김"을 돌려준다.
  const onLogin = request.nextUrl.pathname === LOGIN_PATH;
  if (!data?.claims && !onLogin && !request.headers.has("next-action")) {
    const url = request.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    url.search = "";
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie); // 갱신 실패로 지우는 쿠키도 싣는다
    return redirect;
  }
  return response;
}

const LOGIN_PATH = "/prof/login";

export const config = { matcher: ["/prof/:path*"] };
