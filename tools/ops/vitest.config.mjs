import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

// Unit tests only. `test/**/*.int.test.ts` need Docker / the dev stack and run with `pnpm test:int`
// (vitest.int.config.mjs) — the gate's `turbo run test` never picks them up (critique M15).
export default mergeConfig(base, {
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    exclude: ["test/**/*.int.test.ts", "node_modules/**", "dist/**"],
    testTimeout: 30_000,
    // Domain gate: `vitest run src/domain --coverage` (90 % lines / 85 % branches), provider pinned to vitest.
    coverage: { provider: "v8", include: ["src/domain/**"], thresholds: { lines: 90, branches: 85 } },
    // Stage 1 skeleton has no tests yet; the ops-domain lane adds them.
    passWithNoTests: true,
  },
});
