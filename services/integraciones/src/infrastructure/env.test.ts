import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  DEFAULT_WEBHOOK_SECRET,
  type IntegracionesEnv,
  devToolsEnabled,
  integracionesEnvProblem,
  integracionesEnvSchema,
  integracionesEnvWarnings,
  webhookSecretStrong,
} from "./env.js";

const parse = (over: Record<string, string> = {}) => z.object(integracionesEnvSchema).parse(over);
const env = (over: Record<string, string> = {}, envName: IntegracionesEnv["ENV_NAME"] = "dev") =>
  ({ ...parse(over), ENV_NAME: envName }) as unknown as IntegracionesEnv;
const STRONG = "a-real-netops-webhook-secret-of-32-chars-or-more";

describe("integraciones env (CONTRACT §11)", () => {
  it("defaults: simulated, dev secret, 300 s tolerance, 30 s push, 60 min recompute", () => {
    expect(parse()).toMatchObject({
      NETOPS_MODE: "simulated",
      NETOPS_WEBHOOK_SECRET: DEFAULT_WEBHOOK_SECRET,
      NETOPS_WEBHOOK_TOLERANCE_SEC: 300,
      NETOPS_PUSH_INTERVAL_SEC: 30,
      NETOPS_CONTROLS_POLL_MIN: 15,
      NETOPS_CONTROLS_STALE_HOURS: 24,
      NETOPS_DELIVERY_RETRY_HOURS: 24,
      NETOPS_HTTP_TIMEOUT_MS: 10_000,
      NETOPS_RECOMPUTE_INTERVAL_MIN: 60,
    });
    expect(parse({ NETOPS_API_URL: "", NETOPS_API_TOKEN: "" })).toMatchObject({ NETOPS_API_URL: undefined, NETOPS_API_TOKEN: undefined });
  });

  it("refuses a short secret, a push interval under 10 s and a recompute interval under 5 min", () => {
    expect(() => parse({ NETOPS_WEBHOOK_SECRET: "short" })).toThrow();
    expect(() => parse({ NETOPS_PUSH_INTERVAL_SEC: "5" })).toThrow();
    expect(() => parse({ NETOPS_RECOMPUTE_INTERVAL_MIN: "4" })).toThrow();
  });

  it("guards: real needs URL + token; change-me refused in real, staging and prod", () => {
    expect(integracionesEnvProblem(env())).toBeNull();
    expect(integracionesEnvProblem(env({ NETOPS_MODE: "real" }))).toContain("NETOPS_API_URL");
    expect(integracionesEnvProblem(env({ NETOPS_MODE: "real", NETOPS_API_URL: "https://netops.example.test", NETOPS_API_TOKEN: "t" }))).toContain(
      "NETOPS_WEBHOOK_SECRET",
    );
    expect(integracionesEnvProblem(env({ NETOPS_MODE: "real", NETOPS_API_URL: "https://netops.example.test", NETOPS_API_TOKEN: "t", NETOPS_WEBHOOK_SECRET: STRONG }))).toBeNull();
    expect(integracionesEnvProblem(env({}, "staging"))).toContain("NETOPS_WEBHOOK_SECRET");
    expect(integracionesEnvProblem(env({ NETOPS_WEBHOOK_SECRET: STRONG }, "prod"))).toBeNull();
  });

  it("prod or staging simulated boots with a warning (D15)", () => {
    expect(integracionesEnvWarnings(env({ NETOPS_WEBHOOK_SECRET: STRONG }, "prod"))).toHaveLength(1);
    expect(integracionesEnvWarnings(env())).toEqual([]);
  });

  it("dev tools only in dev|test with simulated; secret strength", () => {
    expect(devToolsEnabled({ ENV_NAME: "dev", NETOPS_MODE: "simulated" })).toBe(true);
    expect(devToolsEnabled({ ENV_NAME: "test", NETOPS_MODE: "simulated" })).toBe(true);
    expect(devToolsEnabled({ ENV_NAME: "staging", NETOPS_MODE: "simulated" })).toBe(false);
    expect(devToolsEnabled({ ENV_NAME: "dev", NETOPS_MODE: "real" })).toBe(false);
    expect(webhookSecretStrong({ NETOPS_WEBHOOK_SECRET: DEFAULT_WEBHOOK_SECRET })).toBe(false);
    expect(webhookSecretStrong({ NETOPS_WEBHOOK_SECRET: STRONG })).toBe(true);
  });
});
