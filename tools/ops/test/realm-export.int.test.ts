/**
 * Partial export of the dev realm → production sanitizer: no secret value left, no error finding (§11.1).
 * Skipped unless OPS_INT_STACK=1 (needs the dev Keycloak and KEYCLOAK_ADMIN* or VIJOR_OPS_SECRET).
 */
import { describe, expect, it } from "vitest";

import { clientIdsOf, partialExport } from "../src/adapters/keycloak.js";
import { sanitizeForProduction } from "../src/commands/realm-sanitize.js";
import { loadOpsEnv } from "../src/env.js";

describe.skipIf(process.env.OPS_INT_STACK !== "1")("realm export (dev Keycloak) sanitized", () => {
  it("exports the realm with its clients and sanitizes it with 0 secrets", async () => {
    const r = loadOpsEnv({ ...process.env, BACKUP_ENV: "dev" });
    if (!r.ok) throw new Error(r.errors.join("; "));
    const raw: unknown = JSON.parse((await partialExport(r.env)).toString("utf8"));
    expect(clientIdsOf(raw)).toEqual(expect.arrayContaining(["erp", "portal", "tecnico", "clientes-service", "vijor-ops"]));
    const s = sanitizeForProduction(raw);
    expect(s.secrets).toEqual([]);
    expect(s.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(s.text).not.toContain("**********");
    expect(s.text).not.toMatch(/vijor\.test|localhost:310/);
  });
});
