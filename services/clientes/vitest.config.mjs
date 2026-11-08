import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

export default mergeConfig(base, {
  // integration files share the dev database (outbox assertions, republish counts): run them one at a time
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    // Domain gate (Phase 5, D26): `vitest run src/domain --coverage` (the M365 rules in src/domain/m365.ts), provider @vitest/coverage-v8 pinned to vitest.
    coverage: { provider: "v8", include: ["src/domain/**"], thresholds: { lines: 90, branches: 85 } },
  },
});
