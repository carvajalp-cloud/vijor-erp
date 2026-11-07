import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

export default mergeConfig(base, {
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Integration files share the dev database, its outbox and the server RAM (N40, C10).
    fileParallelism: false,
    // Domain gate (N40): `vitest run src/domain --coverage`, provider @vitest/coverage-v8 pinned to vitest.
    coverage: { provider: "v8", thresholds: { lines: 90, branches: 85 } },
  },
});
