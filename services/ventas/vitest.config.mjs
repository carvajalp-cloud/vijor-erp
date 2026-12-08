import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

export default mergeConfig(base, {
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Domain gate (Phase 9, like mesa): `vitest run src/domain --coverage`, provider pinned to vitest.
    coverage: { provider: "v8", include: ["src/domain/**/*.ts"], exclude: ["src/domain/**/*.test.ts"], thresholds: { lines: 90, branches: 85 } },
  },
});
