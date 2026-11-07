import { afterEach, describe, expect, it, vi } from "vitest";

import { GATEWAY_ENV_KEYS, billingEnvSchema, configuredGateways, defaultBillingEnabled, facturacionEnvShape, isDevEnv, validateBillingEnv } from "./env.js";

const BASE = {
  SERVICE_NAME: "facturacion",
  DATABASE_URL: "postgresql://facturacion:x@localhost:5432/vijor_facturacion",
  AUTH_DISABLED: "true",
};

const CARD = { CARD_PROVIDER: "procesador", CARD_API_URL: "https://card.example.test/api/", CARD_API_KEY: "k", CARD_WEBHOOK_SECRET: "s" };
const ACH = { ACH_PROVIDER: "banco", ACH_API_URL: "https://ach.example.test/api/", ACH_API_KEY: "k", ACH_WEBHOOK_SECRET: "s" };
const YAPPY = { YAPPY_API_URL: "https://yappy.example.test/", YAPPY_MERCHANT_ID: "m", YAPPY_SECRET_KEY: "k", YAPPY_WEBHOOK_SECRET: "s" };
const PAC = { PAC_PROVIDER: "pac", PAC_API_URL: "https://pac.example.test/", PAC_API_KEY: "k", PAC_WEBHOOK_SECRET: "s" };

const parse = (extra: Record<string, string>) => billingEnvSchema.parse({ ...BASE, ...extra });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("facturacionEnvShape (CONTRACT §12)", () => {
  it("defaults of §12 with an empty .env (blank values mean unset)", () => {
    vi.stubEnv("ENV_NAME", "dev");
    const env = parse({ PAC_PROVIDER: "", YAPPY_API_URL: "", CARD_FEE_PERCENT: "" });
    expect(env.PAYMENTS_MODE).toBe("simulated");
    expect(env.PAC_MODE).toBe("simulated");
    expect(env.BILLING_ENABLED).toBe(true);
    expect(env.BILLING_COUNTED_USERS).toBe(false);
    expect(env.PAC_PROVIDER).toBeUndefined();
    expect(env.YAPPY_API_URL).toBeUndefined();
    expect(env.PAC_QUERY_URL).toBe("https://dgi-fep.mef.gob.pa/Consultas/FacturasPorCUFE");
    expect(env).toMatchObject({
      ISSUER_RUC: "155586305-2-2014",
      ISSUER_DV: "26",
      ISSUER_NAME: "Vijor Networks, S.A.",
      ISSUER_ADDRESS: "San Francisco, Ciudad de Panamá",
      PAC_BRANCH: "0000",
      PAC_POINT_OF_SALE: "001",
      BILLING_SWEEP_MS: 300_000,
      BILLING_ISSUE_HOUR: 7,
      BILLING_DUE_DAYS: 5,
      DUNNING_SUSPEND_DAY: 18,
      SUSPEND_NOTICE_MIN_HOURS: 48,
      PAYMENT_LINK_DAYS: 30,
      PENDING_TIMEOUT_HOURS_ACH: 72,
      PENDING_TIMEOUT_HOURS_YAPPY: 24,
      CARD_FEE_PERCENT: "3.50",
      CARD_FEE_FIXED: "0.50",
      CARD_ITBMS_WITHHOLDING: "0.50",
      YAPPY_FEE_PERCENT: "1.00",
      YAPPY_FEE_MIN: "0.02",
      YAPPY_FEE_CAP: "10.70",
      ACH_FEE_FIXED: "0.00",
      PUBLIC_SITE_URL: "http://localhost:3100",
      ERP_URL: "http://localhost:3101",
      GOTENBERG_URL: "http://localhost:3005",
      S3_ENDPOINT: "http://localhost:3900",
      S3_REGION: "garage",
    });
  });

  it("uses the kit's S3 names (never redefined) and normalizes fee decimals", () => {
    expect(Object.keys(facturacionEnvShape)).toEqual(expect.arrayContaining(["S3_ENDPOINT", "S3_REGION", "S3_ACCESS_KEY", "S3_SECRET_KEY", "GOTENBERG_URL"]));
    const env = parse({ S3_ACCESS_KEY: "a", S3_SECRET_KEY: "b", CARD_FEE_PERCENT: "3.5", YAPPY_FEE_CAP: "10.7", BILLING_COUNTED_USERS: "true", BILLING_DUE_DAYS: "7" });
    expect(env.S3_ACCESS_KEY).toBe("a");
    expect(env.CARD_FEE_PERCENT).toBe("3.50");
    expect(env.YAPPY_FEE_CAP).toBe("10.70");
    expect(env.BILLING_COUNTED_USERS).toBe(true);
    expect(env.BILLING_DUE_DAYS).toBe(7);
  });

  it("rejects malformed values", () => {
    expect(() => parse({ PAYMENTS_MODE: "sandbox" })).toThrow();
    expect(() => parse({ CARD_FEE_PERCENT: "3.505" })).toThrow();
    expect(() => parse({ CARD_FEE_PERCENT: "-1" })).toThrow();
    expect(() => parse({ BILLING_ISSUE_HOUR: "24" })).toThrow();
    expect(() => parse({ PAC_BRANCH: "1" })).toThrow();
    expect(() => parse({ BILLING_ENABLED: "yes" })).toThrow();
    expect(() => parse({ PAC_API_URL: "not a url" })).toThrow();
  });

  it("§17 M11: BILLING_ENABLED defaults to true in dev/test and false in staging/prod", () => {
    expect(defaultBillingEnabled(undefined)).toBe(true);
    expect(defaultBillingEnabled("")).toBe(true);
    expect(defaultBillingEnabled("dev")).toBe(true);
    expect(defaultBillingEnabled("test")).toBe(true);
    expect(defaultBillingEnabled("staging")).toBe(false);
    expect(defaultBillingEnabled("prod")).toBe(false);
    vi.stubEnv("ENV_NAME", "prod");
    expect(parse({ ENV_NAME: "prod" }).BILLING_ENABLED).toBe(false);
    vi.stubEnv("ENV_NAME", "staging");
    expect(parse({ ENV_NAME: "staging" }).BILLING_ENABLED).toBe(false);
    expect(parse({ ENV_NAME: "staging", BILLING_ENABLED: "true" }).BILLING_ENABLED).toBe(true);
    vi.stubEnv("ENV_NAME", "test");
    expect(parse({ ENV_NAME: "test" }).BILLING_ENABLED).toBe(true);
  });

  it("isDevEnv", () => {
    expect(isDevEnv("dev")).toBe(true);
    expect(isDevEnv("test")).toBe(true);
    expect(isDevEnv("staging")).toBe(false);
    expect(isDevEnv("prod")).toBe(false);
  });
});

describe("validateBillingEnv (P20, §17 M11, §6.1, §6.2)", () => {
  it("dev with simulated modes boots", () => {
    expect(() => validateBillingEnv(parse({ ENV_NAME: "dev", BILLING_ENABLED: "true" }))).not.toThrow();
  });

  it("prod + enabled + simulated payments → refused", () => {
    expect(() => validateBillingEnv(parse({ ENV_NAME: "prod", BILLING_ENABLED: "true", PAC_MODE: "real", ...PAC }))).toThrow("PAYMENTS_MODE=simulated is not allowed in prod");
  });

  it("prod + enabled + simulated PAC → refused", () => {
    expect(() => validateBillingEnv(parse({ ENV_NAME: "prod", BILLING_ENABLED: "true", PAYMENTS_MODE: "real", ...CARD }))).toThrow("PAC_MODE=simulated is not allowed in prod");
  });

  it("prod + BILLING_ENABLED=false boots without real modes", () => {
    expect(() => validateBillingEnv(parse({ ENV_NAME: "prod", BILLING_ENABLED: "false" }))).not.toThrow();
  });

  it("prod + enabled + both real and configured → boots", () => {
    expect(() => validateBillingEnv(parse({ ENV_NAME: "prod", BILLING_ENABLED: "true", PAYMENTS_MODE: "real", PAC_MODE: "real", ...CARD, ...ACH, ...PAC }))).not.toThrow();
  });

  it("staging may run simulated modes (only prod refuses them)", () => {
    expect(() => validateBillingEnv(parse({ ENV_NAME: "staging", BILLING_ENABLED: "true" }))).not.toThrow();
  });

  it("PAYMENTS_MODE=real requires at least one configured gateway", () => {
    expect(() => validateBillingEnv(parse({ PAYMENTS_MODE: "real" }))).toThrow("PAYMENTS_MODE=real requires at least one configured gateway");
    expect(() => validateBillingEnv(parse({ PAYMENTS_MODE: "real", ...YAPPY }))).not.toThrow();
  });

  it("PAYMENTS_MODE=real refuses a half-configured gateway and names only the missing variables", () => {
    const err = (() => {
      try {
        validateBillingEnv(parse({ PAYMENTS_MODE: "real", ...ACH, CARD_PROVIDER: "procesador", CARD_API_KEY: "secret-value-xyz" }));
      } catch (e) {
        return e as Error;
      }
      return null;
    })();
    expect(err?.message).toBe("PAYMENTS_MODE=real: the tarjeta gateway is incomplete (missing CARD_API_URL, CARD_WEBHOOK_SECRET)");
    expect(err?.message).not.toContain("secret-value-xyz");
  });

  it("PAC_MODE=real requires PAC_PROVIDER, PAC_API_URL and PAC_API_KEY, then PAC_WEBHOOK_SECRET", () => {
    expect(() => validateBillingEnv(parse({ PAC_MODE: "real" }))).toThrow("PAC_MODE=real requires PAC_PROVIDER, PAC_API_URL and PAC_API_KEY");
    expect(() => validateBillingEnv(parse({ PAC_MODE: "real", PAC_PROVIDER: "p", PAC_API_URL: "https://pac.example.test/" }))).toThrow("PAC_MODE=real requires PAC_PROVIDER, PAC_API_URL and PAC_API_KEY");
    expect(() => validateBillingEnv(parse({ PAC_MODE: "real", ...PAC, PAC_WEBHOOK_SECRET: "" }))).toThrow("PAC_MODE=real requires PAC_WEBHOOK_SECRET");
    expect(() => validateBillingEnv(parse({ PAC_MODE: "real", ...PAC }))).not.toThrow();
  });

  it("configuredGateways lists complete gateways in the order tarjeta, ach, yappy", () => {
    expect(configuredGateways(parse({}))).toEqual([]);
    expect(configuredGateways(parse({ ...YAPPY, ...CARD }))).toEqual(["tarjeta", "yappy"]);
    expect(configuredGateways(parse({ ...YAPPY, ...CARD, ...ACH }))).toEqual(["tarjeta", "ach", "yappy"]);
    expect(GATEWAY_ENV_KEYS.tarjeta).toHaveLength(4);
  });
});
