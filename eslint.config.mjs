import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// 서버 규칙 5: 서버 열쇠 클라이언트는 학생용 모듈과 교수 쓰기 모듈만 부른다 (01_기획/데이터구조.md).
const adminImport = {
  group: ["**/supabase/admin", "@/lib/supabase/admin"],
  message: "서버 열쇠(admin)는 src/lib/student/ 와 src/lib/professor/write/ 에서만 쓴다 (서버 규칙 5).",
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: { "no-restricted-imports": ["error", { patterns: [adminImport] }] },
  },
  {
    files: ["src/lib/student/**", "src/lib/professor/write/**"],
    rules: { "no-restricted-imports": "off" },
  },
  // scripts/가 Node로 직접 부르는 순수 파일: server-only·next·"@/" 경로·서버 열쇠·로그인 쿠키 금지.
  {
    files: ["src/lib/rules.ts", "src/lib/sentences.ts", "src/lib/db-errors.ts", "src/lib/ai/claude.ts", "src/lib/ai/client.ts", "src/lib/exam-ai/**", "src/lib/professor/auth-core.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "server-only", message: "scripts/가 부를 수 있게 server-only를 붙이지 않는다." }],
          patterns: [
            adminImport,
            { group: ["next", "next/*"], message: "순수 파일은 next/*에 기대지 않는다." },
            { group: ["@/*"], message: "Node 스크립트가 풀 수 있게 상대 경로를 쓴다." },
            { group: ["**/supabase/professor", "**/student/*", "**/professor/*", "**/ai/server"], message: "서버 층 파일을 부르지 않는다." },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
