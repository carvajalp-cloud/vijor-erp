import { mergeConfig } from "vitest/config";
import base from "@vijor/config/vitest";

export default mergeConfig(base, {
  test: {
    // *.int.test.ts need the dev stack (DATABASE_URL, NATS_URL); CI provides them as services.
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
