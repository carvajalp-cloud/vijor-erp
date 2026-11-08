import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { requireMfa, safeCallbackUrl, withoutTokens } from "./auth-guards";
import { accountIdOf, acrOf, decodeClaims, devAcr, devIdentityEnabled, encodeDevUser, rolesOf } from "./dev-identity";
import { isPortalCustomer, routeDecision } from "./route-decision";

const ACCOUNT = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
const customer = { accessToken: "tok", roles: ["cliente"], accountId: ACCOUNT };

describe("safeCallbackUrl (/login?callbackUrl=, copied from tecnico)", () => {
  it.each([
    ["/tickets?estado=todos", "/tickets?estado=todos"],
    ["/facturas", "/facturas"],
    ["/../bitacora", "/bitacora"],
    ["/%5Cevil.example", "/%5Cevil.example"],
  ])("keeps the app path %s", (value, expected) => {
    expect(safeCallbackUrl(value)).toBe(expected);
  });

  it.each([undefined, null, "", "tickets", "https://evil.example/login", "//evil", "//evil.example", "/\\evil.example", "/\t/evil.example", "/login", "/login?callbackUrl=/x"])(
    "refuses %j (open redirect or loop)",
    (value) => {
      expect(safeCallbackUrl(value)).toBe("/");
    },
  );
});

describe("withoutTokens (GET /api/auth/session never carries a Keycloak token)", () => {
  const session = { user: { name: "TEST Cliente", email: "a@b.test" }, expires: "2026-12-07T14:00:00.000Z", accessToken: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln", roles: ["cliente"], accountId: ACCOUNT };
  const answer = (body: unknown): Response => {
    const headers = new Headers({ "content-type": "application/json", "content-length": "999" });
    headers.append("set-cookie", "portal.session-token=abc; Path=/; HttpOnly");
    return new Response(JSON.stringify(body), { status: 200, headers });
  };

  it("drops the tokens and keeps status, headers and cookies", async () => {
    const out = await withoutTokens(answer({ ...session, refreshToken: "eyJyZWZyZXNoIn0", idToken: "eyJpZCJ9" }));
    const text = await out.text();
    expect(text).not.toMatch(/eyJ|accessToken|refreshToken|idToken/);
    expect(JSON.parse(text)).toEqual({ user: session.user, expires: session.expires, roles: ["cliente"], accountId: ACCOUNT });
    expect(out.headers.get("content-length")).toBeNull();
    expect(out.headers.getSetCookie()).toEqual(["portal.session-token=abc; Path=/; HttpOnly"]);
  });

  it("drops the acr too (Phase 7: server-only, like the token)", async () => {
    const out = await withoutTokens(answer({ ...session, acr: "mfa" }));
    expect(JSON.parse(await out.text())).toEqual({ user: session.user, expires: session.expires, roles: ["cliente"], accountId: ACCOUNT });
    const onlyAcr = await withoutTokens(answer({ user: session.user, acr: "pwd" }));
    expect(JSON.parse(await onlyAcr.text())).toEqual({ user: session.user });
  });

  it("returns an answer without a token untouched", async () => {
    const signedOut = answer(null);
    expect(await withoutTokens(signedOut)).toBe(signedOut);
    const plain = new Response("ok");
    expect(await withoutTokens(plain)).toBe(plain);
  });
});

describe("routeDecision (middleware, F1.2)", () => {
  it.each(["/login", "/login/x", "/sin-acceso", "/api/auth/session", "/api/auth/callback/keycloak"])("%s passes without a session", (path) => {
    expect(routeDecision(path, "", null)).toEqual({ kind: "pass" });
  });

  it("api without a usable session → 401, never a redirect", () => {
    expect(routeDecision("/api/tickets", "", null)).toEqual({ kind: "unauthorized" });
    expect(routeDecision("/api/tickets", "", { ...customer, error: "RefreshFailed" })).toEqual({ kind: "unauthorized" });
    expect(routeDecision("/api/tickets", "", { roles: ["cliente"], accountId: ACCOUNT })).toEqual({ kind: "unauthorized" });
  });

  it("api of a signed-in non-customer → 403; of a customer → pass", () => {
    expect(routeDecision("/api/tickets", "", { accessToken: "t", roles: ["admin"], accountId: null })).toEqual({ kind: "forbidden" });
    expect(routeDecision("/api/tickets", "", customer)).toEqual({ kind: "pass" });
  });

  it("pages without a session → /login with the callback", () => {
    expect(routeDecision("/tickets", "?estado=todos", null)).toEqual({ kind: "login", callbackUrl: "/tickets?estado=todos" });
    expect(routeDecision("/", "", { ...customer, error: "RefreshFailed" })).toEqual({ kind: "login", callbackUrl: "/" });
  });

  it.each([
    [{ accessToken: "t", roles: ["admin"], accountId: null }],
    [{ accessToken: "t", roles: ["cliente"], accountId: null }],
    [{ accessToken: "t", roles: ["cliente", "contador"], accountId: ACCOUNT }],
    [{ accessToken: "t", roles: [], accountId: ACCOUNT }],
  ])("a page for a non-customer %j → /sin-acceso", (session) => {
    expect(routeDecision("/facturas", "", session)).toEqual({ kind: "noAccess" });
    expect(isPortalCustomer(session)).toBe(false);
  });

  it("a customer's page passes", () => {
    expect(routeDecision("/facturas", "", customer)).toEqual({ kind: "pass" });
  });

  it("the middleware matcher leaves /r/*, /preferencias/* and /api/preferencias/* public (Phase 6 §5.5)", () => {
    const source = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
    const pattern = /matcher:\s*\[\s*"([^"]+)"\s*\]/.exec(source)?.[1];
    expect(pattern).toBe("/((?!_next/|favicon.ico|r/|preferencias/|api/preferencias/).*)");
    const intercepted = (path: string): boolean => new RegExp(`^${pattern ?? ""}$`).test(path);
    for (const path of ["/preferencias/x", `/preferencias/${"a".repeat(48)}`, "/api/preferencias/x", "/r/x"]) expect(intercepted(path), path).toBe(false);
    for (const path of ["/", "/facturas", "/api/tickets", "/api/auth/session", "/login"]) expect(intercepted(path), path).toBe(true);
  });
});

describe("dev identity header (D5)", () => {
  const decode = (v: string): unknown => JSON.parse(Buffer.from(v, "base64url").toString("utf8"));

  it("encodes the kit's strict shape with clientId portal and role cliente", () => {
    const v = encodeDevUser({ sub: "kc-1", name: "TEST Ana", email: "ana@empresa.test", accountId: ACCOUNT });
    expect(decode(v ?? "")).toEqual({ sub: "kc-1", name: "TEST Ana", email: "ana@empresa.test", roles: ["cliente"], accountId: ACCOUNT, clientId: "portal" });
  });

  it("drops an invalid e-mail, clips the name, refuses a missing sub or account", () => {
    const v = encodeDevUser({ sub: "kc-1", name: "x".repeat(200), email: "no-mail", accountId: ACCOUNT });
    expect(decode(v ?? "")).toEqual({ sub: "kc-1", name: "x".repeat(120), roles: ["cliente"], accountId: ACCOUNT, clientId: "portal" });
    expect(encodeDevUser({ sub: " ", accountId: ACCOUNT })).toBeNull();
    expect(encodeDevUser({ sub: "kc", accountId: "not-a-uuid" })).toBeNull();
  });

  it("carries the session's acr when present (Phase 7), never an empty or oversized one", () => {
    expect(decode(encodeDevUser({ sub: "kc-1", accountId: ACCOUNT, acr: "mfa" }) ?? "")).toEqual({ sub: "kc-1", roles: ["cliente"], accountId: ACCOUNT, clientId: "portal", acr: "mfa" });
    for (const acr of [undefined, null, "", "x".repeat(17)]) {
      expect(decode(encodeDevUser({ sub: "kc-1", accountId: ACCOUNT, acr }) ?? "")).toEqual({ sub: "kc-1", roles: ["cliente"], accountId: ACCOUNT, clientId: "portal" });
    }
    expect(devAcr("pwd")).toBe("pwd");
    expect(devAcr("x".repeat(16))).toBe("x".repeat(16));
    expect(devAcr(2)).toBeUndefined();
  });

  it("is on only with PORTAL_DEV_IDENTITY=true", () => {
    expect(devIdentityEnabled({ PORTAL_DEV_IDENTITY: "true" })).toBe(true);
    expect(devIdentityEnabled({ PORTAL_DEV_IDENTITY: "false" })).toBe(false);
    expect(devIdentityEnabled({})).toBe(false);
  });

  it("reads roles and accountId from an access token", () => {
    const payload = Buffer.from(JSON.stringify({ sub: "s", roles: ["cliente"], accountId: ACCOUNT.toUpperCase() })).toString("base64url");
    const claims = decodeClaims(`h.${payload}.sig`);
    expect(rolesOf(claims)).toEqual(["cliente"]);
    expect(accountIdOf(claims)).toBe(ACCOUNT);
    expect(rolesOf({ realm_access: { roles: ["admin", 3] } })).toEqual(["admin"]);
    expect(rolesOf({})).toEqual([]);
    expect(accountIdOf({ accountId: "x" })).toBeNull();
    expect(decodeClaims("garbage")).toEqual({});
    expect(decodeClaims(undefined)).toEqual({});
  });

  it("reads the acr claim (Phase 7)", () => {
    expect(acrOf({ acr: "mfa" })).toBe("mfa");
    expect(acrOf({ acr: "pwd" })).toBe("pwd");
    expect(acrOf({ acr: "" })).toBeUndefined();
    expect(acrOf({ acr: 2 })).toBeUndefined();
    expect(acrOf({})).toBeUndefined();
  });
});

describe("requireMfa (Phase 7 §13.3: (portal) layout and route handlers)", () => {
  const ON = { PORTAL_MFA_ENFORCED: "true" };

  it("passes everyone while PORTAL_MFA_ENFORCED is not true (default, dev)", () => {
    expect(requireMfa({ acr: "pwd" }, {})).toBe(true);
    expect(requireMfa({}, { PORTAL_MFA_ENFORCED: "false" })).toBe(true);
    expect(requireMfa(null, {})).toBe(true);
  });

  it("with enforcement only acr mfa passes", () => {
    expect(requireMfa({ acr: "mfa" }, ON)).toBe(true);
    expect(requireMfa({ acr: "pwd" }, ON)).toBe(false);
    expect(requireMfa({}, ON)).toBe(false);
    expect(requireMfa(undefined, ON)).toBe(false);
  });

  it("reads process.env when no env is given", () => {
    const before = process.env["PORTAL_MFA_ENFORCED"];
    try {
      process.env["PORTAL_MFA_ENFORCED"] = "true";
      expect(requireMfa({ acr: "pwd" })).toBe(false);
      process.env["PORTAL_MFA_ENFORCED"] = "false";
      expect(requireMfa({ acr: "pwd" })).toBe(true);
    } finally {
      if (before === undefined) delete process.env["PORTAL_MFA_ENFORCED"];
      else process.env["PORTAL_MFA_ENFORCED"] = before;
    }
  });
});
