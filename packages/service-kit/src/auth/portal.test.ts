import "reflect-metadata";

import { type ExecutionContext, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type BaseEnv, loadEnv } from "../env.js";
import { toProblem } from "../http/problem.filter.js";

import { type AuthUser, DEV_USER_HEADER, encodeDevUser, JwtAuthGuard, parseDevUser } from "./jwt.js";
import { PORTAL_MFA_ACR, PortalAccount, portalAccountOf, STAFF_ROLES } from "./portal.js";

const ACC = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f";

// The @PortalAccount() decorator reads PORTAL_MFA_ENFORCED through currentEnv(): a minimal dev/test environment.
process.env["SERVICE_NAME"] ??= "kit-test";
process.env["DATABASE_URL"] ??= "postgresql://kit:kit@localhost:5432/kit";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";

function ctxFor(req: unknown): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class Fake {},
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({}) }),
  } as unknown as ExecutionContext;
}

function soloClientes(user: AuthUser | undefined): unknown {
  try {
    portalAccountOf(user);
  } catch (err) {
    return err;
  }
  return undefined;
}

describe("portalAccountOf (D4)", () => {
  it("a cliente with an account gets that account", () => {
    expect(portalAccountOf({ sub: "c1", roles: ["cliente"], accountId: ACC })).toBe(ACC);
  });

  it.each<[string, AuthUser | undefined]>([
    ["no user", undefined],
    ["admin (the dev user)", { sub: "dev", name: "Dev", roles: ["admin"] }],
    ["cliente without account", { sub: "c1", roles: ["cliente"] }],
    ["admin + cliente + accountId", { sub: "s1", roles: ["admin", "cliente"], accountId: ACC }],
    ["coordinador + cliente + accountId", { sub: "s2", roles: ["coordinador", "cliente"], accountId: ACC }],
    ["verified token from the erp client", { sub: "c1", roles: ["cliente"], accountId: ACC, viaToken: true, clientId: "erp" }],
    ["verified token without azp", { sub: "c1", roles: ["cliente"], accountId: ACC, viaToken: true }],
    ["dev header with clientId erp", { sub: "c1", roles: ["cliente"], accountId: ACC, clientId: "erp" }],
    ["account that is not a uuid", { sub: "c1", roles: ["cliente"], accountId: "acc-1" }],
  ])("%s → 403 solo_clientes", (_label, user) => {
    const err = soloClientes(user);
    expect(err).toBeInstanceOf(ForbiddenException);
    const problem = toProblem(err);
    expect(problem.status).toBe(403);
    expect(problem.detail).toBe("Esta sección es solo para clientes");
    expect(problem.errors).toEqual([{ path: "", code: "solo_clientes", message: "Esta sección es solo para clientes" }]);
  });

  it("every staff role blocks; a verified portal token passes; the dev header with clientId portal passes", () => {
    for (const role of STAFF_ROLES) expect(soloClientes({ sub: "x", roles: [role, "cliente"], accountId: ACC })).toBeInstanceOf(ForbiddenException);
    expect(portalAccountOf({ sub: "c1", roles: ["cliente"], accountId: ACC, viaToken: true, clientId: "portal" })).toBe(ACC);
    expect(portalAccountOf({ sub: "c1", roles: ["cliente"], accountId: ACC, clientId: "portal" })).toBe(ACC);
  });

  it("@PortalAccount() resolves the request user's account (and refuses the dev admin)", () => {
    class Controller {
      list(_account: string) {
        return _account;
      }
    }
    PortalAccount()(Controller.prototype, "list", 0);
    const meta = Reflect.getMetadata("__routeArguments__", Controller, "list") as Record<string, { factory: (data: unknown, ctx: ExecutionContext) => unknown }>;
    const factory = Object.values(meta)[0]?.factory;
    expect(factory).toBeDefined();
    expect(factory?.(undefined, ctxFor({ user: { sub: "c1", roles: ["cliente"], accountId: ACC } }))).toBe(ACC);
    expect(() => factory?.(undefined, ctxFor({ user: { sub: "dev", roles: ["admin"] } }))).toThrow(ForbiddenException);
  });
});

describe("portal MFA (Phase 7, D25; T-PA1…T-PA5)", () => {
  const cliente: AuthUser = { sub: "c1", roles: ["cliente"], accountId: ACC, viaToken: true, clientId: "portal" };
  const MFA = "Necesitas entrar con verificación en dos pasos.";

  function errorOf(fn: () => unknown): unknown {
    try {
      fn();
    } catch (err) {
      return err;
    }
    return undefined;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    loadEnv();
  });

  it("T-PA1 not enforced: a token without acr passes (unchanged behaviour)", () => {
    expect(portalAccountOf(cliente, { mfaEnforced: false })).toBe(ACC);
    expect(portalAccountOf(cliente)).toBe(ACC);
    expect(portalAccountOf({ ...cliente, acr: "pwd" }, {})).toBe(ACC);
  });

  it("T-PA2 enforced: acr mfa passes", () => {
    expect(PORTAL_MFA_ACR).toBe("mfa");
    expect(portalAccountOf({ ...cliente, acr: "mfa" }, { mfaEnforced: true })).toBe(ACC);
  });

  it("T-PA3 enforced: acr pwd (or none) → 403 mfa_requerido", () => {
    for (const user of [{ ...cliente, acr: "pwd" }, cliente, { ...cliente, acr: "MFA" }]) {
      const err = errorOf(() => portalAccountOf(user, { mfaEnforced: true }));
      expect(err).toBeInstanceOf(ForbiddenException);
      const problem = toProblem(err);
      expect(problem.status).toBe(403);
      expect(problem.detail).toBe(MFA);
      expect(problem.errors).toEqual([{ path: "", code: "mfa_requerido", message: MFA }]);
    }
  });

  it("T-PA4 enforced: staff → 403 solo_clientes (the existing checks come first)", () => {
    const err = errorOf(() => portalAccountOf({ sub: "s1", roles: ["coordinador", "cliente"], accountId: ACC, acr: "pwd" }, { mfaEnforced: true }));
    expect(toProblem(err).errors).toEqual([{ path: "", code: "solo_clientes", message: "Esta sección es solo para clientes" }]);
    const noAccount = errorOf(() => portalAccountOf(undefined, { mfaEnforced: true }));
    expect(toProblem(noAccount).errors).toEqual([{ path: "", code: "solo_clientes", message: "Esta sección es solo para clientes" }]);
  });

  it("T-PA5 dev header with acr mfa + enforced → account; the decorator follows PORTAL_MFA_ENFORCED", async () => {
    const header = encodeDevUser({ sub: "demo-1", roles: ["cliente"], accountId: ACC, clientId: "portal", acr: "mfa" });
    const req: { headers: Record<string, string>; user?: AuthUser } = { headers: { [DEV_USER_HEADER]: header } };
    await new JwtAuthGuard(new Reflector(), { AUTH_DISABLED: true } as BaseEnv).canActivate(ctxFor(req));
    expect(req.user?.acr).toBe("mfa");
    expect(portalAccountOf(req.user, { mfaEnforced: true })).toBe(ACC);
    expect(() => parseDevUser(Buffer.from(JSON.stringify({ sub: "x", roles: ["cliente"], acr: "x".repeat(17) })).toString("base64url"))).toThrow(
      UnauthorizedException,
    );

    class Controller {
      list(_account: string) {
        return _account;
      }
    }
    PortalAccount()(Controller.prototype, "list", 0);
    const meta = Reflect.getMetadata("__routeArguments__", Controller, "list") as Record<string, { factory: (data: unknown, ctx: ExecutionContext) => unknown }>;
    const factory = Object.values(meta)[0]?.factory;
    const pwdUser = { sub: "c1", roles: ["cliente"], accountId: ACC, clientId: "portal", acr: "pwd" };
    vi.stubEnv("PORTAL_MFA_ENFORCED", "false");
    loadEnv();
    expect(factory?.(undefined, ctxFor({ user: pwdUser }))).toBe(ACC);
    vi.stubEnv("PORTAL_MFA_ENFORCED", "true");
    loadEnv();
    expect(() => factory?.(undefined, ctxFor({ user: pwdUser }))).toThrow(ForbiddenException);
    expect(factory?.(undefined, ctxFor({ user: { ...pwdUser, acr: "mfa" } }))).toBe(ACC);
  });
});

describe("dev identity header (D5)", () => {
  const devEnv = { AUTH_DISABLED: true } as BaseEnv;
  const authEnv = { AUTH_DISABLED: false, KEYCLOAK_ISSUER: "http://kc/realms/vijor", KEYCLOAK_JWKS_URL: "http://kc/certs" } as BaseEnv;

  it("encode → parse round-trips; the guard uses it instead of the dev admin", async () => {
    const header = encodeDevUser({ sub: "demo-1", name: "Cliente Demo", email: "demo@cliente.test", roles: ["cliente"], accountId: ACC, clientId: "portal" });
    expect(parseDevUser(header)).toEqual({ sub: "demo-1", name: "Cliente Demo", email: "demo@cliente.test", roles: ["cliente"], accountId: ACC, clientId: "portal" });
    const req: { headers: Record<string, string>; user?: AuthUser } = { headers: { [DEV_USER_HEADER]: header } };
    await expect(new JwtAuthGuard(new Reflector(), devEnv).canActivate(ctxFor(req))).resolves.toBe(true);
    expect(req.user?.sub).toBe("demo-1");
    expect(req.user?.viaToken).toBeUndefined();
    expect(portalAccountOf(req.user)).toBe(ACC);
  });

  it("without the header the request is the dev admin (unchanged)", async () => {
    const req: { headers: Record<string, string>; user?: AuthUser } = { headers: {} };
    await new JwtAuthGuard(new Reflector(), devEnv).canActivate(ctxFor(req));
    expect(req.user).toEqual({ sub: "dev", name: "Dev", roles: ["admin"] });
  });

  it.each([
    ["not base64 json", "%%%"],
    ["json that is not an object", Buffer.from("[1,2]").toString("base64url")],
    ["unknown role", Buffer.from(JSON.stringify({ sub: "x", roles: ["dueño"] })).toString("base64url")],
    ["no roles", Buffer.from(JSON.stringify({ sub: "x", roles: [] })).toString("base64url")],
    ["extra key", Buffer.from(JSON.stringify({ sub: "x", roles: ["cliente"], admin: true })).toString("base64url")],
    ["account not a uuid", Buffer.from(JSON.stringify({ sub: "x", roles: ["cliente"], accountId: "acc" })).toString("base64url")],
    ["clientId web", Buffer.from(JSON.stringify({ sub: "x", roles: ["cliente"], clientId: "web" })).toString("base64url")],
  ])("%s → 401 invalid dev user", async (_label, header) => {
    expect(() => parseDevUser(header)).toThrow(UnauthorizedException);
    const req = { headers: { [DEV_USER_HEADER]: header } };
    await expect(new JwtAuthGuard(new Reflector(), devEnv).canActivate(ctxFor(req))).rejects.toThrow("invalid dev user");
  });

  it("is ignored when auth is enabled: a token is still required", async () => {
    const header = encodeDevUser({ sub: "demo-1", roles: ["cliente"], accountId: ACC, clientId: "portal" });
    const req: { headers: Record<string, string>; user?: AuthUser } = { headers: { [DEV_USER_HEADER]: header } };
    await expect(new JwtAuthGuard(new Reflector(), authEnv).canActivate(ctxFor(req))).rejects.toThrow("missing bearer token");
    expect(req.user).toBeUndefined();
  });
});
