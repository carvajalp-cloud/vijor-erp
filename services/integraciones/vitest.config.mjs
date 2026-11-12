import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

// N40: integration files share the dev database and the RAM, so test files run one at a time.
// Coverage (v8, `vitest run src/domain --coverage`) gates src/domain/** at 90 % lines / 85 % branches (like mesa).
export default mergeConfig(base, {
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    coverage: { include: ["src/domain/**"], thresholds: { lines: 90, branches: 85 } },
  },
});
