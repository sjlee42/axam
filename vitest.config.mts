import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// 단위 테스트 (구현순서 "테스트 방식"). 서버 쪽 순수 로직만 본다. 화면 테스트는 나중에 브라우저 테스트로 따로 둔다.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      // server-only는 React 서버 밖에서 부르면 오류를 낸다. 테스트에서는 빈 모듈로 바꿔 끼운다.
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
