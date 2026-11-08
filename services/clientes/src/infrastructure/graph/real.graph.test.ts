import type { Logger } from "@vijor/service-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { graphErrorCode } from "../../domain/m365.js";

import type { GraphEnv } from "./env.js";
import { RealGraphDirectory } from "./real.graph.js";
import { GraphError } from "./types.js";

/** Real Graph client against a scripted fetch (pattern of the kit's keycloak-admin.test.ts): no Microsoft tenant needed. */
interface Call {
  method: string;
  url: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}
interface Reply {
  status: number;
  json?: unknown;
}

const SECRET = "s3cr3t-graph-client-value";
const PASSWORD = "Temp-Pass-9xQ!";
const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const env: GraphEnv = {
  GRAPH_MODE: "real",
  GRAPH_CLIENT_ID: "app-id",
  GRAPH_CLIENT_SECRET: SECRET,
  GRAPH_AUTHORITY: "https://login.test",
  GRAPH_API_URL: "https://graph.test/v1.0",
  GRAPH_TIMEOUT_MS: 10_000,
  M365_SIM_LICENCES: 25,
};

function spyLog() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), trace: vi.fn(), fatal: vi.fn() };
  return { log: log as unknown as Logger, all: () => JSON.stringify(Object.values(log).flatMap((f) => f.mock.calls)) };
}

let tokenSeq = 0;
function stubFetch(route: (call: Call) => Reply | undefined, token: (call: Call) => Reply = () => ({ status: 200, json: { access_token: `tok-${++tokenSeq}`, expires_in: 3600 } })): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const raw = init?.body;
      const body: unknown = typeof raw === "string" ? JSON.parse(raw) : raw instanceof URLSearchParams ? Object.fromEntries(raw) : undefined;
      const call: Call = { method: init?.method ?? "GET", url: String(url), path: decodeURIComponent(u.pathname + u.search), headers: (init?.headers ?? {}) as Record<string, string>, body };
      calls.push(call);
      const reply = u.host === "login.test" ? token(call) : route(call);
      if (!reply) return Promise.resolve(new Response(JSON.stringify({ error: { code: "unexpected", message: `${call.method} ${call.path}` } }), { status: 500 }));
      return Promise.resolve(new Response(reply.json === undefined ? null : JSON.stringify(reply.json), { status: reply.status }));
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const api = (calls: Call[]) => calls.filter((c) => c.url.startsWith("https://graph.test"));
const tokens = (calls: Call[]) => calls.filter((c) => c.url.startsWith("https://login.test"));

describe("RealGraphDirectory — token", () => {
  it("asks the tenant's authority with client_credentials + .default scope, caches per tenant and renews 60 s before expiry", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const calls = stubFetch(() => ({ status: 200, json: { value: [] } }));
    const g = new RealGraphDirectory(env, spyLog().log);
    await g.listUsers(T1);
    await g.listUsers(T1);
    await g.listUsers(T2);
    const t = tokens(calls);
    expect(t).toHaveLength(2);
    expect(t[0]?.path).toBe(`/${T1}/oauth2/v2.0/token`);
    expect(t[1]?.path).toBe(`/${T2}/oauth2/v2.0/token`);
    expect(t[0]?.body).toEqual({ grant_type: "client_credentials", client_id: "app-id", client_secret: SECRET, scope: "https://graph.microsoft.com/.default" });
    expect(api(calls)[0]?.headers.authorization).toMatch(/^Bearer tok-/);
    // 3600 s token: still cached at +3539 s, renewed at +3541 s (margin 60 s)
    now += 3_539_000;
    await g.listUsers(T1);
    expect(tokens(calls)).toHaveLength(2);
    now += 2_000;
    await g.listUsers(T1);
    expect(tokens(calls)).toHaveLength(3);
  });

  it("a refused token (no admin consent) → GraphError 403 Authorization_RequestDenied → m365_sin_permiso; the secret is never logged", async () => {
    const { log, all } = spyLog();
    stubFetch(
      () => ({ status: 200, json: { value: [] } }),
      () => ({ status: 400, json: { error: "invalid_grant", error_description: "AADSTS65001 consent required" } }),
    );
    const g = new RealGraphDirectory(env, log);
    const err = await g.listUsers(T1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GraphError);
    const ge = err as GraphError;
    expect([ge.status, ge.code]).toEqual([403, "Authorization_RequestDenied"]);
    expect(graphErrorCode(ge.status, ge.code, ge.message)).toBe("m365_sin_permiso");
    expect(all()).not.toContain(SECRET);
  });

  it("an authority outage keeps its status (503 → m365_no_disponible)", async () => {
    stubFetch(
      () => undefined,
      () => ({ status: 503, json: { error: "temporarily_unavailable" } }),
    );
    const err = (await new RealGraphDirectory(env, spyLog().log).listUsers(T1).catch((e: unknown) => e)) as GraphError;
    expect([err.status, err.code]).toEqual([503, "temporarily_unavailable"]);
    expect(graphErrorCode(err.status, err.code, err.message)).toBe("m365_no_disponible");
  });

  it("without credentials no request leaves", async () => {
    const calls = stubFetch(() => undefined);
    const g = new RealGraphDirectory({ ...env, GRAPH_CLIENT_SECRET: undefined }, spyLog().log);
    await expect(g.listUsers(T1)).rejects.toMatchObject({ status: 403 });
    expect(calls).toHaveLength(0);
  });
});

describe("RealGraphDirectory — endpoints (§6)", () => {
  it("listSubscribedSkus maps prepaidUnits.enabled / consumedUnits", async () => {
    const calls = stubFetch((c) =>
      c.path === "/v1.0/subscribedSkus"
        ? { status: 200, json: { value: [{ skuId: "sku-1", skuPartNumber: "O365_BUSINESS_ESSENTIALS", consumedUnits: 7, prepaidUnits: { enabled: 25, suspended: 0 } }, { skuId: "sku-2", skuPartNumber: "X" }] } }
        : undefined,
    );
    const skus = await new RealGraphDirectory(env, spyLog().log).listSubscribedSkus(T1);
    expect(skus).toEqual([
      { skuId: "sku-1", skuPartNumber: "O365_BUSINESS_ESSENTIALS", total: 25, consumed: 7 },
      { skuId: "sku-2", skuPartNumber: "X", total: 0, consumed: 0 },
    ]);
    expect(api(calls)[0]?.method).toBe("GET");
  });

  it("listUsers selects the fields, $top=999 and follows @odata.nextLink", async () => {
    const next = "https://graph.test/v1.0/users?$select=id&$top=999&$skiptoken=abc";
    const calls = stubFetch((c) => {
      if (c.path === "/v1.0/users?$select=id,userPrincipalName,displayName,accountEnabled,assignedLicenses&$top=999")
        return { status: 200, json: { value: [{ id: "u1", userPrincipalName: "ana@x.com", displayName: "Ana", accountEnabled: true, assignedLicenses: [{ skuId: "s1" }] }], "@odata.nextLink": next } };
      if (c.url === next) return { status: 200, json: { value: [{ id: "u2", userPrincipalName: "bob@x.com", displayName: null, accountEnabled: false, assignedLicenses: [] }] } };
      return undefined;
    });
    const users = await new RealGraphDirectory(env, spyLog().log).listUsers(T1);
    expect(users).toEqual([
      { id: "u1", userPrincipalName: "ana@x.com", displayName: "Ana", accountEnabled: true, skuIds: ["s1"] },
      { id: "u2", userPrincipalName: "bob@x.com", displayName: "bob@x.com", accountEnabled: false, skuIds: [] },
    ]);
    expect(api(calls)).toHaveLength(2);
    expect(tokens(calls)).toHaveLength(1);
  });

  it("a nextLink outside the Graph host is refused (the token never leaves)", async () => {
    const calls = stubFetch(() => ({ status: 200, json: { value: [], "@odata.nextLink": "https://evil.test/steal" } }));
    await expect(new RealGraphDirectory(env, spyLog().log).listUsers(T1)).rejects.toMatchObject({ code: "badNextLink" });
    expect(calls.some((c) => c.url.startsWith("https://evil.test"))).toBe(false);
  });

  it("findUser: GET /users/{upn}; 404 → null; other errors thrown", async () => {
    stubFetch((c) => {
      if (c.path.startsWith("/v1.0/users/ana@x.com?$select=")) return { status: 200, json: { id: "u1", userPrincipalName: "ana@x.com", displayName: "Ana", accountEnabled: true } };
      if (c.path.startsWith("/v1.0/users/nadie@x.com")) return { status: 404, json: { error: { code: "Request_ResourceNotFound", message: "not found" } } };
      if (c.path.startsWith("/v1.0/users/roto@x.com")) return { status: 500, json: { error: { code: "generalException", message: "boom" } } };
      return undefined;
    });
    const g = new RealGraphDirectory(env, spyLog().log);
    expect(await g.findUser(T1, "ana@x.com")).toEqual({ id: "u1", userPrincipalName: "ana@x.com", displayName: "Ana", accountEnabled: true, skuIds: [] });
    expect(await g.findUser(T1, "nadie@x.com")).toBeNull();
    await expect(g.findUser(T1, "roto@x.com")).rejects.toMatchObject({ status: 500, code: "generalException" });
  });

  it("createUser posts usageLocation PA and a forced-change temporary password; the password is never logged", async () => {
    const { log, all } = spyLog();
    const calls = stubFetch((c) => (c.method === "POST" && c.path === "/v1.0/users" ? { status: 201, json: { id: "u9", userPrincipalName: "ana@x.com", displayName: "Ana Pérez" } } : undefined));
    const user = await new RealGraphDirectory(env, log).createUser(T1, { displayName: "Ana Pérez", givenName: "Ana", surname: "Pérez", mailNickname: "ana", userPrincipalName: "ana@x.com", password: PASSWORD });
    expect(user).toEqual({ id: "u9", userPrincipalName: "ana@x.com", displayName: "Ana Pérez", accountEnabled: true, skuIds: [] });
    expect(api(calls)[0]?.body).toEqual({
      accountEnabled: true,
      displayName: "Ana Pérez",
      givenName: "Ana",
      surname: "Pérez",
      mailNickname: "ana",
      userPrincipalName: "ana@x.com",
      usageLocation: "PA",
      passwordProfile: { password: PASSWORD, forceChangePasswordNextSignIn: true },
    });
    expect(api(calls)[0]?.headers["content-type"]).toBe("application/json");
    expect(all()).not.toContain(PASSWORD);
    expect(all()).not.toContain(SECRET);
    expect(all()).not.toContain("tok-");
  });

  it("createUser conflict → GraphError(400, Request_BadRequest, message) → m365_usuario_existe, nothing secret logged", async () => {
    const { log, all } = spyLog();
    stubFetch(() => ({ status: 400, json: { error: { code: "Request_BadRequest", message: "Another object with the same value for property userPrincipalName already exists." } } }));
    const err = (await new RealGraphDirectory(env, log)
      .createUser(T1, { displayName: "A", givenName: "A", surname: "B", mailNickname: "a", userPrincipalName: "a@x.com", password: PASSWORD })
      .catch((e: unknown) => e)) as GraphError;
    expect(err).toBeInstanceOf(GraphError);
    expect(graphErrorCode(err.status, err.code, err.message)).toBe("m365_usuario_existe");
    expect(log.warn).toHaveBeenCalled();
    expect(all()).not.toContain(PASSWORD);
  });

  it("assignLicense / disableUser / revokeSessions send the documented bodies", async () => {
    const calls = stubFetch((c) => {
      if (c.method === "POST" && c.path === "/v1.0/users/u1/assignLicense") return { status: 200, json: { id: "u1" } };
      if (c.method === "PATCH" && c.path === "/v1.0/users/u1") return { status: 204 };
      if (c.method === "POST" && c.path === "/v1.0/users/u1/revokeSignInSessions") return { status: 200, json: { value: true } };
      return undefined;
    });
    const g = new RealGraphDirectory(env, spyLog().log);
    await g.assignLicense(T1, "u1", ["sku-1"], []);
    await g.assignLicense(T1, "u1", [], ["sku-1", "sku-2"]);
    await g.disableUser(T1, "u1");
    await g.revokeSessions(T1, "u1");
    const a = api(calls);
    expect(a[0]?.body).toEqual({ addLicenses: [{ skuId: "sku-1", disabledPlans: [] }], removeLicenses: [] });
    expect(a[1]?.body).toEqual({ addLicenses: [], removeLicenses: ["sku-1", "sku-2"] });
    expect(a[2]).toMatchObject({ method: "PATCH", body: { accountEnabled: false } });
    expect(a[3]).toMatchObject({ method: "POST", path: "/v1.0/users/u1/revokeSignInSessions", body: undefined });
    expect(a[3]?.headers["content-type"]).toBeUndefined();
  });

  it("directoryRoles: transitiveMemberOf/microsoft.graph.directoryRole with $select=displayName, paginated", async () => {
    const next = "https://graph.test/v1.0/users/u1/transitiveMemberOf/microsoft.graph.directoryRole?$select=displayName&$skiptoken=z";
    const calls = stubFetch((c) => {
      if (c.path === "/v1.0/users/u1/transitiveMemberOf/microsoft.graph.directoryRole?$select=displayName")
        return { status: 200, json: { value: [{ displayName: "Global Administrator" }, { displayName: null }], "@odata.nextLink": next } };
      if (c.url === next) return { status: 200, json: { value: [{ displayName: "User Administrator" }] } };
      if (c.path.startsWith("/v1.0/users/u2/transitiveMemberOf")) return { status: 200, json: { value: [] } };
      return undefined;
    });
    const g = new RealGraphDirectory(env, spyLog().log);
    expect(await g.directoryRoles(T1, "u1")).toEqual(["Global Administrator", "User Administrator"]);
    expect(await g.directoryRoles(T1, "u2")).toEqual([]);
    expect(api(calls)).toHaveLength(3);
  });
});

describe("RealGraphDirectory — errors (§6 mapping)", () => {
  const cases: [number, string, string, string][] = [
    [403, "Authorization_RequestDenied", "Insufficient privileges", "m365_sin_permiso"],
    [404, "Request_ResourceNotFound", "nope", "m365_no_encontrado"],
    [429, "TooManyRequests", "", "m365_no_disponible"],
    [503, "serviceUnavailable", "", "m365_no_disponible"],
    [400, "Request_BadRequest", "License assignment cannot be done because the subscription does not have any available licenses.", "m365_sin_licencias"],
    [500, "generalException", "x", "m365_error"],
  ];
  it.each(cases)("%i %s → %s", async (status, code, message, expected) => {
    stubFetch(() => ({ status, json: { error: { code, message } } }));
    const err = (await new RealGraphDirectory(env, spyLog().log).disableUser(T1, "u1").catch((e: unknown) => e)) as GraphError;
    expect(err).toBeInstanceOf(GraphError);
    expect([err.status, err.code, err.message]).toEqual([status, code, message]);
    expect(graphErrorCode(err.status, err.code, err.message)).toBe(expected);
  });

  it("an error body without JSON still becomes a GraphError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL) =>
        Promise.resolve(String(url).startsWith("https://login.test") ? new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }), { status: 200 }) : new Response("<html>bad gateway</html>", { status: 502 })),
      ),
    );
    const err = (await new RealGraphDirectory(env, spyLog().log).revokeSessions(T1, "u1").catch((e: unknown) => e)) as GraphError;
    expect([err.status, err.code, err.message]).toEqual([502, "", ""]);
    expect(graphErrorCode(err.status, err.code, err.message)).toBe("m365_error");
  });

  it("long Graph messages are clipped to 300 chars", async () => {
    stubFetch(() => ({ status: 500, json: { error: { code: "x", message: "m".repeat(1000) } } }));
    const err = (await new RealGraphDirectory(env, spyLog().log).disableUser(T1, "u1").catch((e: unknown) => e)) as GraphError;
    expect(err.message).toHaveLength(300);
  });

  it("no answer within GRAPH_TIMEOUT_MS → GraphError(0, timeout) → m365_no_disponible; every fetch carries a signal", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL, init?: RequestInit) => {
        signals.push(init?.signal);
        if (String(url).startsWith("https://login.test")) return Promise.resolve(new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }), { status: 200 }));
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
        });
      }),
    );
    const g = new RealGraphDirectory({ ...env, GRAPH_TIMEOUT_MS: 50 }, spyLog().log);
    const err = (await g.listUsers(T1).catch((e: unknown) => e)) as GraphError;
    expect([err.status, err.code]).toEqual([0, "timeout"]);
    expect(graphErrorCode(err.status, err.code, err.message)).toBe("m365_no_disponible");
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it("a network failure → GraphError(0, network)", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("fetch failed"))));
    const err = (await new RealGraphDirectory(env, spyLog().log).listUsers(T1).catch((e: unknown) => e)) as GraphError;
    expect([err.status, err.code]).toEqual([0, "network"]);
  });

  it("a 401 drops the cached token so the next call asks again", async () => {
    let first = true;
    const calls = stubFetch(() => {
      if (first) {
        first = false;
        return { status: 401, json: { error: { code: "InvalidAuthenticationToken", message: "expired" } } };
      }
      return { status: 200, json: { value: [] } };
    });
    const g = new RealGraphDirectory(env, spyLog().log);
    await expect(g.listUsers(T1)).rejects.toMatchObject({ status: 401 });
    await g.listUsers(T1);
    expect(tokens(calls)).toHaveLength(2);
  });
});
