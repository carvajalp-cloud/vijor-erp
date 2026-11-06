// Shared Vitest preset: `import base from "@vijor/config/vitest"; export default mergeConfig(base, {...})`
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/domain/**"], // business rules must be covered (brief §3: SLA, prices, discounts, proration, guarantee)
      thresholds: { lines: 90, branches: 85 },
    },
    restoreMocks: true,
    clearMocks: true,
  },
});
