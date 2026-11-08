import { defineConfig } from "vitest/config";

// Integration tests against the dev stack (local target into /tmp, Azurite when running, dev Keycloak, daemon
// with a fake clock). Standalone on purpose: mergeConfig would append the base unit-test globs to `include`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.int.test.ts"],
    exclude: ["node_modules/**", "dist/**"],
    testTimeout: 300_000,
    hookTimeout: 300_000,
    fileParallelism: false,
    coverage: { enabled: false },
    restoreMocks: true,
    clearMocks: true,
  },
});
