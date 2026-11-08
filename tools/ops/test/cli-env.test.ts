import { describe, expect, it } from "vitest";

import { redact, registerSecret } from "../src/adapters/exec.js";
import { main } from "../src/cli.js";
import { parseArgs } from "../src/commands/args.js";
import { itemKey, parseSelectors, selected } from "../src/commands/context.js";
import { loadOpsEnv, parseOpsClock } from "../src/env.js";

const RCPT = `age1${"q".repeat(58)}`;

describe("parseArgs", () => {
  it("parses command, positionals, value flags, boolean flags and lists", () => {
    const a = parseArgs(["backup", "--only", "pg:vijor_catalogo,garage:fotos", "--only=keycloak", "--dry-run", "x", "--set", "latest"]);
    expect(a.command).toBe("backup");
    expect(a.positionals).toEqual(["x"]);
    expect(a.flags["dry-run"]).toBe(true);
    expect(a.flags.set).toBe("latest");
    expect(a.lists.only).toEqual(["pg:vijor_catalogo", "garage:fotos", "keycloak"]);
  });

  it("does not swallow a following flag as a value", () => {
    const a = parseArgs(["parity", "--base", "https://x.test", "--insecure", "--sitemap"]);
    expect(a.flags.base).toBe("https://x.test");
    expect(a.flags.insecure).toBe(true);
    expect(a.flags.sitemap).toBe(true);
  });
});

describe("selectors", () => {
  it("maps --only values to kinds and keys", () => {
    const s = parseSelectors(["pg:vijor_catalogo", "globals", "garage", "keycloak"]);
    expect(selected(s, "pg", "vijor_catalogo")).toBe(true);
    expect(selected(s, "pg", "vijor_mesa")).toBe(false);
    expect(selected(s, "garage", "fotos")).toBe(true);
    expect(selected(s, "pg_globals", "globals")).toBe(true);
    expect(selected(null, "pg", "anything")).toBe(true);
    expect(() => parseSelectors(["redis"])).toThrow(/unknown --only/);
    expect(itemKey("pg", "keycloak")).toBe("pg/keycloak.dump.age");
    expect(itemKey("pg_globals", "globals")).toBe("pg/globals.sql.age");
    expect(itemKey("garage", "fotos")).toBe("garage/fotos.tar.age");
    expect(itemKey("keycloak_realm", "vijor")).toBe("keycloak/realm-vijor.json.age");
  });
});

describe("env (§9.2)", () => {
  it("applies the defaults", () => {
    const r = loadOpsEnv({ BACKUP_ENV: "dev" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.env.BACKUP_TARGET).toBe("local");
    expect(r.env.PG_DATABASES).toHaveLength(11);
    expect(r.env.S3_BUCKETS).toEqual(["contratos", "facturas", "reportes", "fotos", "firmas", "respaldos"]);
    expect(r.env.BACKUP_RETENTION_YEARLY).toBe(5);
    expect(r.env.BACKUP_MIN_FREE_FACTOR).toBe(2.2);
    expect(r.env.BACKUP_DRILL_ENABLED).toBe(true);
    expect(r.env.OPS_METRICS_PORT).toBe(9105);
  });

  it("azure needs exactly one of SAS URL / connection string, and never echoes them", () => {
    // built at run time so the repository secret scanner never sees a SAS-shaped literal
    const sas = `https://acct.blob.core.windows.net/vijor-backups?sv=2024&${"sig"}=${["Super", "Secret", "Signature", "Value123"].join("")}`;
    const cs = "DefaultEndpointsProtocol=https;AccountName=acct;AccountKey=TopSecretAccountKeyValue==";
    for (const env of [{}, { AZURE_BLOB_SAS_URL: sas, AZURE_BLOB_CONNECTION_STRING: cs }]) {
      const r = loadOpsEnv({ BACKUP_ENV: "prod", BACKUP_TARGET: "azure", ...env });
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      const text = r.errors.join("\n");
      expect(text).toMatch(/exactly one of AZURE_BLOB_SAS_URL or AZURE_BLOB_CONNECTION_STRING/);
      expect(text).not.toMatch(/SuperSecret|TopSecret/);
    }
    expect(loadOpsEnv({ BACKUP_ENV: "prod", BACKUP_TARGET: "azure", AZURE_BLOB_SAS_URL: sas }).ok).toBe(true);
  });

  it("rejects bad values without echoing them", () => {
    const r = loadOpsEnv({ BACKUP_ENV: "produccion-secreta", BACKUP_AGE_RECIPIENTS: "not-a-key" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join("\n")).not.toMatch(/produccion-secreta|not-a-key/);
    expect(r.errors.some((e) => e.startsWith("BACKUP_ENV:"))).toBe(true);
    expect(r.errors.some((e) => e.startsWith("BACKUP_AGE_RECIPIENTS:"))).toBe(true);
  });

  it("refuses OPS_CLOCK for staging and prod", () => {
    expect(loadOpsEnv({ BACKUP_ENV: "prod", OPS_CLOCK: "2026-11-08T06:00:00Z,60" }).ok).toBe(false);
    expect(loadOpsEnv({ BACKUP_ENV: "staging", OPS_CLOCK: "2026-11-08T06:00:00Z,60" }).ok).toBe(false);
    expect(loadOpsEnv({ BACKUP_ENV: "rehearsal", OPS_CLOCK: "2026-11-08T06:00:00Z,60" }).ok).toBe(true);
  });

  it("parses the recipients list and treats empty strings as unset", () => {
    const r = loadOpsEnv({ BACKUP_ENV: "dev", BACKUP_AGE_RECIPIENTS: `${RCPT}, ${RCPT}`, PGPORT: "", BACKUP_TARGET: "" });
    expect(r.ok && r.env.BACKUP_AGE_RECIPIENTS).toEqual([RCPT, RCPT]);
    expect(r.ok && r.env.PGPORT).toBe(5432);
  });

  it("OPS_CLOCK runs at the given speed", () => {
    let real = 1_000_000;
    const now = parseOpsClock("2026-11-08T06:00:00Z,60", () => real);
    expect(now().toISOString()).toBe("2026-11-08T06:00:00.000Z");
    real += 1000;
    expect(now().toISOString()).toBe("2026-11-08T06:01:00.000Z");
    expect(() => parseOpsClock("nope")).toThrow();
  });
});

describe("redact", () => {
  it("removes SAS signatures, account keys, passwords, bearer tokens and registered secrets", () => {
    registerSecret("registered-secret-value");
    const t = redact(
      "GET https://a.blob.core.windows.net/c?sv=1&sig=abc%2Bdef ... AccountKey=XYZ==; PGPASSWORD=p4ss password=hunter2 Bearer eyJabc.def registered-secret-value",
    );
    expect(t).not.toMatch(/abc%2Bdef|XYZ==|p4ss|hunter2|eyJabc|registered-secret-value/);
    expect(t).toMatch(/sig=\*\*\*/);
  });
});

describe("cli", () => {
  it("prints the usage with exit 2 without a command and exit 2 on an unknown one", async () => {
    let out = "";
    let err = "";
    expect(await main([], (s) => (out += s), (s) => (err += s))).toBe(2);
    expect(out).toMatch(/usage: ops/);
    expect(await main(["nope"], (s) => (out += s), (s) => (err += s))).toBe(2);
    expect(err).toMatch(/unknown command/);
  });

  it("backup without BACKUP_ENV is a missing precondition (exit 2)", async () => {
    const saved = process.env.BACKUP_ENV;
    delete process.env.BACKUP_ENV;
    let err = "";
    expect(await main(["backup"], () => undefined, (s) => (err += s))).toBe(2);
    expect(err).toMatch(/BACKUP_ENV: required/);
    if (saved !== undefined) process.env.BACKUP_ENV = saved;
  });

  it("metrics prints the ops metric names of §10.1", async () => {
    let out = "";
    expect(await main(["metrics"], (s) => (out += s))).toBe(0);
    for (const m of [
      "vijor_backup_last_success_timestamp_seconds",
      "vijor_backup_last_failure_timestamp_seconds",
      "vijor_backup_last_set_bytes",
      "vijor_backup_last_duration_seconds",
      "vijor_backup_drill_last_success_timestamp_seconds",
      "vijor_backup_sets_complete",
      "vijor_backup_target_info",
    ]) {
      expect(out).toContain(`# TYPE ${m} gauge`);
    }
  });
});
