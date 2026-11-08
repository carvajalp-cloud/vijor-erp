import { describe, expect, it } from "vitest";

import { PORTAL_MFA_ACR, mfaEnforced, mfaSatisfied, routeDecision } from "./route-decision";

/** Phase 7 CONTRACT §13.3: portal MFA outcomes of the middleware decision (T-RD-M1…8). */
const ACCOUNT = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
const customer = (acr?: string) => ({ accessToken: "tok", roles: ["cliente"], accountId: ACCOUNT, ...(acr === undefined ? {} : { acr }) });
const ON = { mfaEnforced: true };

describe("routeDecision with PORTAL_MFA_ENFORCED (§13.3)", () => {
  it("T-RD-M1 enforced false, customer acr pwd, / → pass (existing behaviour)", () => {
    expect(routeDecision("/", "", customer("pwd"), { mfaEnforced: false })).toEqual({ kind: "pass" });
    expect(routeDecision("/", "", customer("pwd"))).toEqual({ kind: "pass" });
    expect(routeDecision("/api/tickets", "", customer("pwd"))).toEqual({ kind: "pass" });
  });

  it("T-RD-M2 enforced true, acr mfa, /facturas → pass", () => {
    expect(routeDecision("/facturas", "", customer("mfa"), ON)).toEqual({ kind: "pass" });
    expect(routeDecision("/api/tickets", "", customer("mfa"), ON)).toEqual({ kind: "pass" });
  });

  it("T-RD-M3 enforced true, acr pwd, /facturas?x=1 → mfa with the callback", () => {
    expect(routeDecision("/facturas", "?x=1", customer("pwd"), ON)).toEqual({ kind: "mfa", callbackUrl: "/facturas?x=1" });
  });

  it("T-RD-M4 enforced true, acr pwd, /api/tickets → mfaRequired (never a redirect)", () => {
    expect(routeDecision("/api/tickets", "", customer("pwd"), ON)).toEqual({ kind: "mfaRequired" });
    expect(routeDecision("/api", "", customer("pwd"), ON)).toEqual({ kind: "mfaRequired" });
  });

  it.each(["/login", "/api/auth/signin", "/api/auth/session", "/sin-acceso"])("T-RD-M5 enforced true, %s passes", (path) => {
    expect(routeDecision(path, path === "/login" ? "?mfa=1" : "", customer("pwd"), ON)).toEqual({ kind: "pass" });
    expect(routeDecision(path, "", null, ON)).toEqual({ kind: "pass" });
  });

  it("T-RD-M6 enforced true, no session → login / unauthorized (login before mfa)", () => {
    expect(routeDecision("/facturas", "", null, ON)).toEqual({ kind: "login", callbackUrl: "/facturas" });
    expect(routeDecision("/api/tickets", "", null, ON)).toEqual({ kind: "unauthorized" });
    expect(routeDecision("/facturas", "", { ...customer("mfa"), error: "RefreshFailed" }, ON)).toEqual({ kind: "login", callbackUrl: "/facturas" });
  });

  it("T-RD-M7 enforced true, staff session acr pwd → noAccess / forbidden (before mfa)", () => {
    const staff = { accessToken: "t", roles: ["admin"], accountId: null, acr: "pwd" };
    expect(routeDecision("/facturas", "", staff, ON)).toEqual({ kind: "noAccess" });
    expect(routeDecision("/api/tickets", "", staff, ON)).toEqual({ kind: "forbidden" });
  });

  it("T-RD-M8 enforced true, acr undefined → mfa", () => {
    expect(routeDecision("/", "", customer(), ON)).toEqual({ kind: "mfa", callbackUrl: "/" });
    expect(routeDecision("/api/tickets", "", customer(), ON)).toEqual({ kind: "mfaRequired" });
    expect(routeDecision("/", "", customer(""), ON)).toEqual({ kind: "mfa", callbackUrl: "/" });
    expect(routeDecision("/", "", customer("MFA"), ON)).toEqual({ kind: "mfa", callbackUrl: "/" });
  });
});

describe("mfaEnforced / mfaSatisfied", () => {
  it("reads PORTAL_MFA_ENFORCED at run time: only the exact string true enforces", () => {
    expect(mfaEnforced({ PORTAL_MFA_ENFORCED: "true" })).toBe(true);
    for (const v of ["false", "TRUE", "1", "", undefined]) expect(mfaEnforced({ PORTAL_MFA_ENFORCED: v })).toBe(false);
    expect(mfaEnforced({})).toBe(false);
  });

  it("is satisfied when not enforced or acr is mfa", () => {
    expect(PORTAL_MFA_ACR).toBe("mfa");
    expect(mfaSatisfied(null, false)).toBe(true);
    expect(mfaSatisfied(customer("pwd"), false)).toBe(true);
    expect(mfaSatisfied(customer("mfa"), true)).toBe(true);
    expect(mfaSatisfied(customer("pwd"), true)).toBe(false);
    expect(mfaSatisfied(null, true)).toBe(false);
  });
});
