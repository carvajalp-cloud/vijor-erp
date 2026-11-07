import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

export default mergeConfig(base, {
  // integration files share the dev database (outbox assertions, republish counts): run them one at a time
  test: { include: ["src/**/*.test.ts", "test/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 60_000, fileParallelism: false },
});
