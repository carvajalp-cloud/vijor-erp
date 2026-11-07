import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

// Integration files share the dev database and the dispatcher picks every queued row: run them one at a time.
export default mergeConfig(base, {
  test: { include: ["src/**/*.test.ts", "test/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 60_000, fileParallelism: false },
});
