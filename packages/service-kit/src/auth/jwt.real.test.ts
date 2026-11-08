import "reflect-metadata";

import { type ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";

import type { BaseEnv } from "../env.js";

import { type AuthUser, JwtAuthGuard, toUser } from "./jwt.js";
import { portalAccountOf } from "./portal.js";

/** The real JWT path (AUTH_DISABLED=false) with a local key pair through JWKS_RESOLVER (§19 M12): no Keycloak needed. */
const ISSUER = "http://localhost:8080/realms/vijor";
const ACC = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f";
const env = { AUTH_DISABLED: false, KEYCLOAK_ISSUER: ISSUER, KEYCLOAK_JWKS_URL: "http://127.0.0.1:9/never-called" } as BaseEnv;

let guard: JwtAuthGuard;
let sign: (claims: JWTPayload, issuer?: string) => Promise<string>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  guard = new JwtAuthGuard(new Reflector(), env, createLocalJWKSet({ keys: [jwk] }));
  sign = (claims, issuer = ISSUER) =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "test-key" }).setIssuer(issuer).setSubject("kc-user-1").setIssuedAt().setExpirationTime("5m").sign(privateKey);
});

function ctxFor(req: unknown): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class Fake {},
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

async function userFor(token: string): Promise<AuthUser | undefined> {
  const req: { headers: Record<string, string>; user?: AuthUser } = { headers: { authorization: `Bearer ${token}` } };
  await guard.canActivate(ctxFor(req));
  return req.user;
}

describe("JwtAuthGuard with a verified token", () => {
  it("a portal token (azp portal, roles [cliente], accountId) passes PortalAccount", async () => {
    const user = await userFor(await sign({ azp: "portal", roles: ["cliente"], accountId: ACC, name: "Cliente Demo", email: "demo@cliente.test" }));
    expect(user).toMatchObject({ sub: "kc-user-1", roles: ["cliente"], accountId: ACC, clientId: "portal", viaToken: true, name: "Cliente Demo" });
    expect(portalAccountOf(user)).toBe(ACC);
  });

  it("realm_access roles are merged; staff + cliente → 403", async () => {
    const user = await userFor(await sign({ azp: "portal", realm_access: { roles: ["cliente", "coordinador", "offline_access"] }, accountId: ACC }));
    expect(user?.roles.sort()).toEqual(["cliente", "coordinador"]);
    expect(() => portalAccountOf(user)).toThrow(ForbiddenException);
  });

  it("a cliente token issued to the erp client → 403", async () => {
    const user = await userFor(await sign({ azp: "erp", roles: ["cliente"], accountId: ACC }));
    expect(user?.clientId).toBe("erp");
    expect(() => portalAccountOf(user)).toThrow(ForbiddenException);
  });

  it("a portal token without accountId → 403", async () => {
    const user = await userFor(await sign({ azp: "portal", roles: ["cliente"] }));
    expect(() => portalAccountOf(user)).toThrow(ForbiddenException);
  });

  it("a token from another issuer, a tampered token or no token → 401", async () => {
    await expect(userFor(await sign({ azp: "portal", roles: ["cliente"], accountId: ACC }, "http://evil/realms/vijor"))).rejects.toThrow("invalid token");
    const good = await sign({ azp: "portal", roles: ["cliente"], accountId: ACC });
    const [h, , s] = good.split(".");
    const forged = `${h}.${Buffer.from(JSON.stringify({ sub: "x", azp: "portal", roles: ["admin"], iss: ISSUER })).toString("base64url")}.${s}`;
    await expect(userFor(forged)).rejects.toThrow("invalid token");
    await expect(guard.canActivate(ctxFor({ headers: {} }))).rejects.toThrow("missing bearer token");
  });
});

describe("acr (Phase 7, T-PA6)", () => {
  it("toUser reads acr from a signed token; enforced MFA passes only with acr mfa", async () => {
    const mfa = await userFor(await sign({ azp: "portal", roles: ["cliente"], accountId: ACC, acr: "mfa" }));
    expect(mfa?.acr).toBe("mfa");
    expect(portalAccountOf(mfa, { mfaEnforced: true })).toBe(ACC);
    const pwd = await userFor(await sign({ azp: "portal", roles: ["cliente"], accountId: ACC, acr: "1" }));
    expect(pwd?.acr).toBe("1");
    expect(() => portalAccountOf(pwd, { mfaEnforced: true })).toThrow(ForbiddenException);
    expect(toUser({ sub: "u3", acr: 2 })).toEqual({ sub: "u3", roles: [] });
  });
});

describe("toUser", () => {
  it("maps azp → clientId and keeps only known roles", () => {
    expect(toUser({ sub: "u1", azp: "tecnico", roles: ["tecnico", "uma_authorization"], email: "t@vijor.test" })).toEqual({ sub: "u1", roles: ["tecnico"], email: "t@vijor.test", clientId: "tecnico" });
    expect(toUser({ sub: "u2" })).toEqual({ sub: "u2", roles: [] });
  });
});
