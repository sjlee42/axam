import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // 교수 화면은 localhost, 학생 화면은 127.0.0.1로 나눠 띄운다 (같은 브라우저에서 Supabase 로그인 쿠키가 섞이지 않게).
  // 개발 서버는 localhost만 기본으로 받아서, 127.0.0.1에서는 HMR 연결이 막혀 화면이 hydration되지 않는다 (버튼이 반응 없음).
  allowedDevOrigins: ["127.0.0.1"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
