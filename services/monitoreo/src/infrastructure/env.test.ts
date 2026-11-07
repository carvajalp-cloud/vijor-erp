import { baseEnvSchema } from "@vijor/service-kit";
import { describe, expect, it } from "vitest";

import { type MonitoreoEnv, assertMonitoreoEnv, monitoreoEnvProblem, monitoreoEnvSchema } from "./env.js";

const schema = baseEnvSchema.extend(monitoreoEnvSchema);
const SECRET = "una-clave-de-prueba-larga-123456";
const parse = (over: Record<string, string> = {}): MonitoreoEnv =>
  schema.parse({
    SERVICE_NAME: "monitoreo",
    DATABASE_URL: "postgresql://monitoreo@localhost/vijor_monitoreo",
    ...over,
  });

describe("monitoreoEnvSchema", () => {
  it("has a default for every key and treats empty .env.example values as unset", () => {
    const env = parse({ RMM_BASE_URL: "", RMM_API_KEY: "" });
    expect(env).toMatchObject({
      RMM_MODE: "simulated",
      RMM_WEBHOOK_SECRET: "change-me-rmm-webhook-secret",
      RMM_BACKUP_MAX_AGE_HOURS: 36,
      LINK_PROBE_INTERVAL_SEC: 60,
      LINK_FAILURE_THRESHOLD: 3,
      LINK_RECOVERY_THRESHOLD: 2,
      LINK_PROBE_TIMEOUT_MS: 5000,
      LINK_FLAP_WINDOW_MIN: 30,
      LINK_CONTROL_TARGET: "https://dns.google",
      LINK_CONTROL_BLIND_RUNS: 5,
      DEVICE_ACTIVE_DAYS: 30,
      LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN: 360,
    });
    expect(env.RMM_BASE_URL).toBeUndefined();
    expect(env.RMM_API_KEY).toBeUndefined();
    expect(monitoreoEnvProblem(env)).toBeNull();
  });

  it("coerces numbers and enforces the minimums", () => {
    expect(parse({ LINK_PROBE_INTERVAL_SEC: "120", LINK_PROBE_TIMEOUT_MS: "800" })).toMatchObject({
      LINK_PROBE_INTERVAL_SEC: 120,
      LINK_PROBE_TIMEOUT_MS: 800,
    });
    expect(() => parse({ LINK_PROBE_INTERVAL_SEC: "10" })).toThrow();
    expect(() => parse({ LINK_PROBE_TIMEOUT_MS: "100" })).toThrow();
    expect(() => parse({ RMM_WEBHOOK_SECRET: "corta" })).toThrow();
    expect(() => parse({ RMM_MODE: "fake" })).toThrow();
  });
});

describe("LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN (A1, D30)", () => {
  it("defaults to 360, coerces and keeps 1..10 080", () => {
    expect(parse().LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN).toBe(360);
    expect(parse({ LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN: "1" }).LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN).toBe(1);
    expect(parse({ LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN: "10080" }).LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN).toBe(
      10_080,
    );
    expect(() => parse({ LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN: "0" })).toThrow();
    expect(() => parse({ LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN: "10081" })).toThrow();
    expect(() => parse({ LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN: "6.5" })).toThrow();
  });
});

describe("monitoreoEnvProblem (boot guards)", () => {
  it("refuses the simulated RMM in prod only", () => {
    expect(monitoreoEnvProblem(parse({ ENV_NAME: "prod", RMM_WEBHOOK_SECRET: SECRET }))).toBe(
      "RMM_MODE=simulated is not allowed in prod",
    );
    expect(monitoreoEnvProblem(parse({ ENV_NAME: "staging", RMM_WEBHOOK_SECRET: SECRET }))).toBeNull();
    expect(monitoreoEnvProblem(parse({ ENV_NAME: "test" }))).toBeNull();
  });

  it("real mode needs the URL, the key and a real webhook secret", () => {
    expect(monitoreoEnvProblem(parse({ RMM_MODE: "real", RMM_WEBHOOK_SECRET: SECRET }))).toBe(
      "RMM_MODE=real requires RMM_BASE_URL and RMM_API_KEY",
    );
    expect(
      monitoreoEnvProblem(
        parse({ RMM_MODE: "real", RMM_BASE_URL: "https://api.rmm.test", RMM_WEBHOOK_SECRET: SECRET }),
      ),
    ).toBe("RMM_MODE=real requires RMM_BASE_URL and RMM_API_KEY");
    const real = { RMM_MODE: "real", RMM_BASE_URL: "https://api.rmm.test", RMM_API_KEY: "key" };
    expect(monitoreoEnvProblem(parse(real))).toBe(
      "RMM_WEBHOOK_SECRET must be changed when RMM_MODE=real or ENV_NAME is staging/prod",
    );
    expect(monitoreoEnvProblem(parse({ ...real, RMM_WEBHOOK_SECRET: SECRET }))).toBeNull();
    expect(monitoreoEnvProblem(parse({ ...real, ENV_NAME: "prod", RMM_WEBHOOK_SECRET: SECRET }))).toBeNull();
  });

  it("refuses the default webhook secret in staging", () => {
    expect(monitoreoEnvProblem(parse({ ENV_NAME: "staging" }))).toBe(
      "RMM_WEBHOOK_SECRET must be changed when RMM_MODE=real or ENV_NAME is staging/prod",
    );
  });

  it("refuses a control target that is not http(s)", () => {
    expect(monitoreoEnvProblem(parse({ LINK_CONTROL_TARGET: "ftp://dns.google" }))).toBe(
      "LINK_CONTROL_TARGET must be an http(s) URL",
    );
    expect(monitoreoEnvProblem(parse({ LINK_CONTROL_TARGET: "http://127.0.0.1:4545/" }))).toBeNull();
  });

  it("assertMonitoreoEnv throws the problem", () => {
    expect(() => assertMonitoreoEnv(parse({ ENV_NAME: "prod" }))).toThrow(
      "RMM_MODE=simulated is not allowed in prod",
    );
    expect(() => assertMonitoreoEnv(parse())).not.toThrow();
  });
});
