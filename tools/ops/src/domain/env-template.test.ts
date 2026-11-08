import { describe, expect, it } from "vitest";

import { checkEnvTemplate, checkProdBootPolicy, NATS_PASSWORD_FORMAT, parseEnvLines, PUBLIC_VALUES, SECRET_VARS, varsReferenced } from "./env-template.js";
import type { Finding } from "./findings.js";

const codes = (f: Finding[]): string[] => f.map((x) => `${x.code}:${x.path}`).sort();

describe("varsReferenced / checkEnvTemplate (CONTRACT §13.1.8)", () => {
  it("T-ENV1 missing required variable", () => {
    const refs = varsReferenced("environment:\n  A: ${A:?set A}\n  B: ${B}\n  C: $C\n");
    expect(refs.map((r) => [r.name, r.required])).toEqual([
      ["A", true],
      ["B", true],
      ["C", true],
    ]);
    expect(codes(checkEnvTemplate(refs, "A=1\nB=2\n", SECRET_VARS))).toEqual(["missing:C"]);
  });
  it("T-ENV2 secret with a value", () => {
    const refs = varsReferenced("x: ${REDIS_PASSWORD:?} ${S3_SECRET_KEY:?} ${TURNSTILE_SECRET:?}");
    expect(codes(checkEnvTemplate(refs, "REDIS_PASSWORD=abc\nS3_SECRET_KEY=CHANGE_ME\nTURNSTILE_SECRET=\n", SECRET_VARS))).toEqual(["secret_value:REDIS_PASSWORD"]);
  });
  it("T-ENV3 unused key is a warning", () => {
    const f = checkEnvTemplate(varsReferenced("x: ${A}"), "A=1\nX=2\n", SECRET_VARS);
    expect(f).toEqual([expect.objectContaining({ code: "unused", path: "X", severity: "warning" })]);
  });
  it("T-ENV4 duplicate key", () => {
    expect(codes(checkEnvTemplate(varsReferenced("${A}"), "A=1\n# c\nA=2\n", SECRET_VARS))).toEqual(["duplicate:A"]);
  });
  it("T-ENV5 default-only variable is not required", () => {
    const refs = varsReferenced("a: ${B:-x}\nb: ${D-y}");
    expect(refs).toEqual([
      { name: "B", required: false, hasDefault: true },
      { name: "D", required: false, hasDefault: true },
    ]);
    expect(checkEnvTemplate(refs, "", SECRET_VARS)).toEqual([]);
  });
  it("T-ENV6 $$ escapes and comments are ignored", () => {
    expect(varsReferenced("cmd: echo $$HOME $${NOTVAR}\n# ${COMMENTED}\nx: ${A?msg}\ny: ${ ")).toEqual([{ name: "A", required: true, hasDefault: false }]);
  });
  it("T-ENV7 merge per name: required wins, nested defaults found", () => {
    expect(varsReferenced("a: ${C:-x}\nb: ${C:?y}\nc: ${E:-${F}}")).toEqual([
      { name: "C", required: true, hasDefault: true },
      { name: "E", required: false, hasDefault: true },
      { name: "F", required: true, hasDefault: false },
    ]);
  });
  it("T-ENV12 public values and dev passwords", () => {
    const refs = varsReferenced("${ITBMS_RATE} ${PG_PASS_MESA:?} ${APEX}");
    expect(codes(checkEnvTemplate(refs, "ITBMS_RATE=\nPG_PASS_MESA=mesa_dev_password\nAPEX=vijornetworks.com\n", SECRET_VARS))).toEqual(["public_value_missing:ITBMS_RATE", "secret_value:PG_PASS_MESA"]);
    expect(codes(checkEnvTemplate(varsReferenced("${X}"), "X=foo_dev_password\n", SECRET_VARS))).toEqual(["secret_value:X"]);
    expect(PUBLIC_VALUES).toContain("MARKETING_SITE_HOSTS");
    expect(SECRET_VARS.has("CADDY_DNS_API_TOKEN")).toBe(true);
    expect(SECRET_VARS.has("PG_PASS_KEYCLOAK")).toBe(true);
  });
  it("parseEnvLines: export, quotes and inline comments", () => {
    expect(parseEnvLines("export A=1\nB=\"x y\"\nC='z' \nD=v # note\nnot a line\n")).toEqual([
      { key: "A", value: "1", line: 1 },
      { key: "B", value: "x y", line: 2 },
      { key: "C", value: "z", line: 3 },
      { key: "D", value: "v", line: 4 },
    ]);
  });
});

describe("checkProdBootPolicy (critique B4)", () => {
  const ok = {
    notificaciones: { WHATSAPP_MODE: "real", EMAIL_MODE: "real" },
    ventas: { TURNSTILE_SECRET: "set" },
    facturacion: { BILLING_ENABLED: "false", PAYMENTS_MODE: "simulated", PAC_MODE: "simulated" },
    monitoreo: { RMM_MODE: "real" },
  };
  it("a compliant production environment passes", () => {
    expect(checkProdBootPolicy(ok, "prod")).toEqual([]);
    expect(checkProdBootPolicy({}, "prod")).toEqual([]);
  });
  it("T-ENV8 simulated WhatsApp in prod", () => {
    expect(codes(checkProdBootPolicy({ ...ok, notificaciones: { WHATSAPP_MODE: "simulated", EMAIL_MODE: "real" } }, "prod"))).toEqual(["notif_simulated:notificaciones"]);
    expect(codes(checkProdBootPolicy({ ...ok, notificaciones: { WHATSAPP_MODE: "real" } }, "prod"))).toEqual(["notif_simulated:notificaciones"]);
  });
  it("T-ENV9 ventas without the Turnstile secret", () => {
    expect(codes(checkProdBootPolicy({ ...ok, ventas: { TURNSTILE_SECRET: "" } }, "prod"))).toEqual(["ventas_turnstile:ventas"]);
  });
  it("T-ENV10 billing enabled with a simulated PAC", () => {
    expect(codes(checkProdBootPolicy({ ...ok, facturacion: { BILLING_ENABLED: "true", PAYMENTS_MODE: "real", PAC_MODE: "simulated" } }, "prod"))).toEqual(["billing_simulated:facturacion"]);
    expect(checkProdBootPolicy({ ...ok, facturacion: { BILLING_ENABLED: "false", PAC_MODE: "simulated" } }, "prod")).toEqual([]);
    expect(checkProdBootPolicy({ ...ok, facturacion: { BILLING_ENABLED: "true", PAYMENTS_MODE: "real", PAC_MODE: "real" } }, "prod")).toEqual([]);
  });
  it("T-ENV11 simulated RMM is a warning; staging has no rules", () => {
    const f = checkProdBootPolicy({ ...ok, monitoreo: { RMM_MODE: "simulated" } }, "prod");
    expect(f).toEqual([expect.objectContaining({ code: "rmm_absent", severity: "warning" })]);
    const allSimulated = {
      notificaciones: { WHATSAPP_MODE: "simulated", EMAIL_MODE: "simulated" },
      ventas: {},
      facturacion: { BILLING_ENABLED: "true", PAYMENTS_MODE: "simulated", PAC_MODE: "simulated" },
      monitoreo: { RMM_MODE: "simulated" },
    };
    expect(checkProdBootPolicy(allSimulated, "staging")).toEqual([]);
  });
  it("T-ENV13 clientes with a simulated Keycloak admin is an error in staging and prod", () => {
    for (const env of ["staging", "prod"] as const) {
      const f = checkProdBootPolicy({ ...ok, clientes: { KEYCLOAK_ADMIN_MODE: "simulated" } }, env);
      expect(f).toEqual([expect.objectContaining({ code: "keycloak_admin_simulated", path: "clientes", severity: "error" })]);
      expect(codes(checkProdBootPolicy({ ...ok, clientes: { KEYCLOAK_ADMIN_MODE: "" } }, env))).toEqual(["keycloak_admin_simulated:clientes"]);
      expect(checkProdBootPolicy({ ...ok, clientes: { KEYCLOAK_ADMIN_MODE: "real" } }, env)).toEqual([]);
      expect(checkProdBootPolicy({ ...ok, clientes: {} }, env)).toEqual([]);
    }
  });
  it("T-ENV14 a filled NATS_PASSWORD must be alphanumeric, start with a letter, ≥ 16 chars (staging and prod)", () => {
    for (const env of ["staging", "prod"] as const) {
      for (const bad of ["1abcdefghijklmnop", "nabc-def_ghijklmnop", "nShort123", "n" + "a".repeat(14) + "$"]) {
        const f = checkProdBootPolicy({ ...ok, nats: { NATS_PASSWORD: bad }, ventas: { TURNSTILE_SECRET: "set", NATS_PASSWORD: bad } }, env);
        expect(f).toEqual([expect.objectContaining({ code: "nats_password_format", path: "nats", severity: "error" })]);
      }
      // without a `nats` component (env-check's flat template) it is reported once, on the first carrier
      expect(codes(checkProdBootPolicy({ ...ok, ventas: { TURNSTILE_SECRET: "set", NATS_PASSWORD: "bad-pass" }, mesa: { NATS_PASSWORD: "bad-pass" } }, env))).toEqual(["nats_password_format:ventas"]);
      for (const good of ["n" + "0123456789abcdef".repeat(4), "Abcdefghijklmnop", "", "CHANGE_ME", "change-me-check-nats"]) {
        expect(checkProdBootPolicy({ ...ok, nats: { NATS_PASSWORD: good } }, env)).toEqual([]);
      }
    }
    expect(NATS_PASSWORD_FORMAT.test("n" + "a".repeat(15))).toBe(true);
    expect(NATS_PASSWORD_FORMAT.test("n" + "a".repeat(14))).toBe(false);
  });
});
