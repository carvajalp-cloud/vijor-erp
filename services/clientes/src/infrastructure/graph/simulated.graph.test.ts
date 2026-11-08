import type { Database, Logger } from "@vijor/service-kit";
import { describe, expect, it, vi } from "vitest";

import { graphErrorCode } from "../../domain/m365.js";

import type { m365SimDirectory } from "./sim-directory.schema.js";
import { SIM_ERRORS, SimulatedGraphDirectory, simBehaviour, simulatedSkuId } from "./simulated.graph.js";
import { GraphError } from "./types.js";

/**
 * Unit part of the simulated directory (no database): alias behaviours that answer before any query, and the SKU id.
 * The table-backed behaviour (create/licence/disable/roles/seed, `lento-`, `licencia-`, concurrency) is covered by the
 * clientes integration suite (`test/m365.int.test.ts`, clientes lane).
 */
const untouchableDb = new Proxy(
  {},
  {
    get() {
      throw new Error("the database must not be touched");
    },
  },
) as unknown as Database<{ m365SimDirectory: typeof m365SimDirectory }>;
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger;
const T = "33333333-3333-4333-8333-333333333333";
const input = (alias: string) => ({ displayName: "Demo", givenName: "Demo", surname: "Uno", mailNickname: alias, userPrincipalName: `${alias}@demo.test`, password: "Never-Logged-123" });

describe("SimulatedGraphDirectory (CONTRACT §6)", () => {
  it("reports mode simulated", () => {
    expect(new SimulatedGraphDirectory(untouchableDb, 25, log).mode).toBe("simulated");
  });

  it("simBehaviour reads the alias prefix (any case)", () => {
    expect(simBehaviour("falla-demo@x.com")).toBe("falla");
    expect(simBehaviour("EXISTE-demo@x.com")).toBe("existe");
    expect(simBehaviour("lento-1@x.com")).toBe("lento");
    expect(simBehaviour("licencia-a@x.com")).toBe("licencia");
    expect(simBehaviour("ana@x.com")).toBeNull();
    expect(simBehaviour("ana-falla-@x.com")).toBeNull();
  });

  it("falla- → GraphError(503, serviceUnavailable) → m365_no_disponible, before any query", async () => {
    const g = new SimulatedGraphDirectory(untouchableDb, 25, log);
    const err = (await g.createUser(T, input("falla-demo")).catch((e: unknown) => e)) as GraphError;
    expect(err).toBeInstanceOf(GraphError);
    expect([err.status, err.code]).toEqual([503, "serviceUnavailable"]);
    expect(graphErrorCode(err.status, err.code, err.message)).toBe("m365_no_disponible");
    await expect(g.findUser(T, "falla-demo@demo.test")).rejects.toMatchObject({ status: 503 });
  });

  it("existe- → GraphError(400, Request_BadRequest, 'already exists') → m365_usuario_existe, before any query", async () => {
    const err = (await new SimulatedGraphDirectory(untouchableDb, 25, log).createUser(T, input("existe-demo")).catch((e: unknown) => e)) as GraphError;
    expect([err.status, err.code]).toEqual([400, "Request_BadRequest"]);
    expect(graphErrorCode(err.status, err.code, err.message)).toBe("m365_usuario_existe");
  });

  it("the canned errors map to the expected API codes", () => {
    const code = (e: GraphError) => graphErrorCode(e.status, e.code, e.message);
    expect(code(SIM_ERRORS.licenceFailed())).toBe("m365_sin_licencias");
    expect(code(SIM_ERRORS.noLicences())).toBe("m365_sin_licencias");
    expect(code(SIM_ERRORS.notFound())).toBe("m365_no_encontrado");
    expect(code(SIM_ERRORS.unknownSku())).toBe("m365_error");
  });

  it("the simulated SKU is a stable uuidv5 of the tenant (case-insensitive), different per tenant", () => {
    const a = simulatedSkuId(T);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(simulatedSkuId(T.toUpperCase())).toBe(a);
    expect(simulatedSkuId("44444444-4444-4444-8444-444444444444")).not.toBe(a);
  });

  it("the password of a refused alias never reaches the log", async () => {
    const info = vi.fn();
    const g = new SimulatedGraphDirectory(untouchableDb, 25, { ...log, info });
    await g.createUser(T, input("falla-x")).catch(() => undefined);
    expect(JSON.stringify(info.mock.calls)).not.toContain("Never-Logged-123");
  });
});
