import type { Database, Logger } from "@vijor/service-kit";
import { integer, pgTable, uuid } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

import type { m365SimDirectory } from "./sim-directory.schema.js";

import { buildGraph, graphAvailable, graphEnvSchema, graphStatusMode, GraphUnavailableError, RealGraphDirectory, SimulatedGraphDirectory, UnavailableGraphDirectory, validateGraphEnv } from "./index.js";

const db = {} as Database<{ m365SimDirectory: typeof m365SimDirectory }>;
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) as unknown as Logger & { warn: ReturnType<typeof vi.fn> };
const defaults = graphEnvSchema.parse({});

describe("graph env (CONTRACT §14)", () => {
  it("defaults: simulated, Microsoft authority and v1.0 API, 10 s timeout, 25 simulated licences", () => {
    expect(defaults).toEqual({
      GRAPH_MODE: "simulated",
      GRAPH_CLIENT_ID: undefined,
      GRAPH_CLIENT_SECRET: undefined,
      GRAPH_AUTHORITY: "https://login.microsoftonline.com",
      GRAPH_API_URL: "https://graph.microsoft.com/v1.0",
      GRAPH_TIMEOUT_MS: 10_000,
      M365_SIM_LICENCES: 25,
    });
  });

  it("empty strings of .env.example mean unset; numbers are coerced", () => {
    const env = graphEnvSchema.parse({ GRAPH_MODE: "real", GRAPH_CLIENT_ID: "", GRAPH_CLIENT_SECRET: "", GRAPH_TIMEOUT_MS: "2500", M365_SIM_LICENCES: "3" });
    expect(env.GRAPH_CLIENT_ID).toBeUndefined();
    expect(env.GRAPH_TIMEOUT_MS).toBe(2500);
    expect(env.M365_SIM_LICENCES).toBe(3);
    expect(() => graphEnvSchema.parse({ GRAPH_MODE: "fake" })).toThrow();
  });

  it("real mode without id/secret is a boot error that names no value", () => {
    expect(() => validateGraphEnv({ ...defaults, GRAPH_MODE: "real" })).toThrow(/GRAPH_CLIENT_ID and GRAPH_CLIENT_SECRET/);
    expect(() => validateGraphEnv({ ...defaults, GRAPH_MODE: "real", GRAPH_CLIENT_ID: "id" })).toThrow();
    expect(() => validateGraphEnv({ ...defaults, GRAPH_MODE: "real", GRAPH_CLIENT_ID: "id", GRAPH_CLIENT_SECRET: "s" })).not.toThrow();
    expect(() => validateGraphEnv(defaults)).not.toThrow();
  });

  it("the shape merges into loadEnv's extra shape (app.module.ts)", () => {
    expect(Object.keys(graphEnvSchema.shape).sort()).toEqual(["GRAPH_API_URL", "GRAPH_AUTHORITY", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET", "GRAPH_MODE", "GRAPH_TIMEOUT_MS", "M365_SIM_LICENCES"]);
  });
});

describe("buildGraph (D9)", () => {
  it("simulated in dev and test", () => {
    for (const ENV_NAME of ["dev", "test"] as const) {
      const g = buildGraph({ ...defaults, ENV_NAME }, db, log());
      expect(g).toBeInstanceOf(SimulatedGraphDirectory);
      expect(graphStatusMode(g)).toBe("simulated");
      expect(graphAvailable(g)).toBe(true);
    }
  });

  it("simulated is refused outside dev|test: a stub whose calls throw GraphUnavailableError, /status says no_disponible", async () => {
    for (const ENV_NAME of ["staging", "prod"] as const) {
      const l = log();
      const g = buildGraph({ ...defaults, ENV_NAME }, db, l);
      expect(g).toBeInstanceOf(UnavailableGraphDirectory);
      expect(g.mode).toBe("simulated");
      expect(graphStatusMode(g)).toBe("no_disponible");
      expect(graphAvailable(g)).toBe(false);
      expect(l.warn).toHaveBeenCalledTimes(1);
      const calls = [
        g.listSubscribedSkus("t"),
        g.listUsers("t"),
        g.findUser("t", "a@b.c"),
        g.createUser("t", { displayName: "a", givenName: "a", surname: "b", mailNickname: "a", userPrincipalName: "a@b.c", password: "x" }),
        g.assignLicense("t", "u", [], []),
        g.disableUser("t", "u"),
        g.revokeSessions("t", "u"),
        g.directoryRoles("t", "u"),
      ];
      for (const c of calls) await expect(c).rejects.toBeInstanceOf(GraphUnavailableError);
      const err = (await g.listUsers("t").catch((e: unknown) => e)) as GraphUnavailableError;
      expect([err.status, err.code]).toEqual([503, "serviceUnavailable"]);
    }
  });

  it("real in any environment with credentials; without them a boot error", () => {
    const real = buildGraph({ ...defaults, GRAPH_MODE: "real", GRAPH_CLIENT_ID: "id", GRAPH_CLIENT_SECRET: "s", ENV_NAME: "prod" }, db, log());
    expect(real).toBeInstanceOf(RealGraphDirectory);
    expect(graphStatusMode(real)).toBe("real");
    expect(() => buildGraph({ ...defaults, GRAPH_MODE: "real", ENV_NAME: "dev" }, db, log())).toThrow();
  });

  it("accepts clientes' full database type (type-level: a schema with more tables than the sim directory)", () => {
    const _other = pgTable("other", { id: uuid("id").primaryKey(), n: integer("n") });
    const big = {} as Database<{ m365SimDirectory: typeof m365SimDirectory; other: typeof _other }>;
    expect(buildGraph({ ...defaults, ENV_NAME: "test" }, big, log())).toBeInstanceOf(SimulatedGraphDirectory);
  });
});
