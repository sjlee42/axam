import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { demoActive } from "@/lib/demo/config";

import {
  courseCookieChange,
  isPrefetchRequest,
  LMS_COURSE_COOKIE,
  LMS_COURSE_COOKIE_MAX_AGE_SECONDS,
} from "@/lib/lms/course-cookie";

// 교수 화면(/prof)과 시연용 LMS(/lms)의 로그인 세션 갱신 (Next 16에서 middleware.ts의 새 이름).
// 학생 응시 화면(/exam)에는 걸지 않는다 (응시는 서명 쿠키로 확인한다. LMS 학생 계정은 들어가는 입구에만 쓴다).
// 여기서는 세션을 새로 고치고, 로그인 안 됐으면 로그인 화면으로 보내기만 한다. 교수인지는 화면마다 requireProfessor()가 다시 본다
// (서버 액션은 그 화면 경로로 가는 POST라 proxy를 믿지 않는다).
export async function proxy(request: NextRequest) {
  // 공개 데모: 로그인이 없다 (첫 화면에서 고른 역할 쿠키로 들어온다). LMS 과목 쿠키만 그대로 적는다.
  if (demoActive()) {
    const demo = NextResponse.next({ request });
    trackLmsCourse(request, demo);
    return demo;
  }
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
  const loginPath = request.nextUrl.pathname.startsWith("/lms") ? LMS_LOGIN_PATH : LOGIN_PATH;
  const onLogin = request.nextUrl.pathname === loginPath;
  if (!data?.claims && !onLogin && !request.headers.has("next-action")) {
    const url = request.nextUrl.clone();
    url.pathname = loginPath;
    url.search = "";
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie); // 갱신 실패로 지우는 쿠키도 싣는다
    return redirect;
  }
  trackLmsCourse(request, response);
  return response;
}

/**
 * 시연용 LMS 과목 화면을 지나면 그 과목을 짧은 쿠키에 적고, 교수 첫 화면·로그인·LMS 첫 화면에 오면 지운다
 * (교수 시험 화면을 LMS 틀로 감쌀지 정할 때 쓴다, lib/lms/course-cookie.ts). 링크 미리 받기와 서버 액션으로는 바꾸지 않는다.
 */
function trackLmsCourse(request: NextRequest, response: NextResponse): void {
  if (isPrefetchRequest(request.headers) || request.headers.has("next-action")) return;
  const change = courseCookieChange(request.nextUrl.pathname, request.cookies.get(LMS_COURSE_COOKIE)?.value);
  if (change.kind === "clear") response.cookies.delete(LMS_COURSE_COOKIE);
  if (change.kind === "set") {
    response.cookies.set(LMS_COURSE_COOKIE, change.courseId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: LMS_COURSE_COOKIE_MAX_AGE_SECONDS,
    });
  }
}

const LOGIN_PATH = "/prof/login";
/** 시연용 LMS(/lms): 교수·학생이 같은 로그인으로 들어온다. */
const LMS_LOGIN_PATH = "/lms/login";

export const config = { matcher: ["/prof/:path*", "/lms/:path*"] };
