import { afterEach, describe, expect, it, vi } from "vitest";

import type { Logger } from "../logger.js";

import { KeycloakAdminClient, type KeycloakAdminEnv } from "./keycloak-admin.js";

/** Admin REST client against a scripted fetch: no Keycloak needed. */
interface Call {
  method: string;
  path: string;
  body: unknown;
}
interface Reply {
  status: number;
  json?: unknown;
  headers?: Record<string, string>;
}

const env = { KEYCLOAK_URL: "http://kc", KEYCLOAK_REALM: "vijor", KEYCLOAK_CLIENT_ID: "clientes-service", KEYCLOAK_CLIENT_SECRET: "secret", KEYCLOAK_ADMIN_MODE: "real" } as KeycloakAdminEnv;
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger;
const TOKEN: Reply = { status: 200, json: { access_token: "t", expires_in: 300 } };
const ROLE: Reply = { status: 200, json: { id: "r1", name: "cliente" } };

function stubFetch(route: (call: Call) => Reply | undefined): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const raw = init?.body;
      const body: unknown = typeof raw === "string" ? JSON.parse(raw) : raw instanceof URLSearchParams ? Object.fromEntries(raw) : undefined;
      const call: Call = { method: init?.method ?? "GET", path: u.pathname + u.search, body };
      calls.push(call);
      const reply = call.path.endsWith("/protocol/openid-connect/token") ? TOKEN : route(call);
      if (!reply) return Promise.resolve(new Response(JSON.stringify({ error: `unexpected ${call.method} ${call.path}` }), { status: 500 }));
      return Promise.resolve(new Response(reply.json === undefined ? null : JSON.stringify(reply.json), { status: reply.status, headers: reply.headers ?? {} }));
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("KeycloakAdminClient.ensureUser", () => {
  it("updates an existing user by sending the full representation back, merged with the new attributes (PUT replaces in Keycloak ≥ 24)", async () => {
    const calls = stubFetch((c) => {
      if (c.method === "GET" && c.path === "/admin/realms/vijor/users?exact=true&email=ana%40x.test") return { status: 200, json: [{ id: "u1" }] };
      if (c.method === "GET" && c.path === "/admin/realms/vijor/users/u1") return { status: 200, json: { id: "u1", username: "ana@x.test", email: "ana@x.test", firstName: "Ana", lastName: "Pérez", attributes: { other: ["keep"] } } };
      if (c.method === "PUT" && c.path === "/admin/realms/vijor/users/u1") return { status: 204 };
      if (c.method === "GET" && c.path === "/admin/realms/vijor/roles/cliente") return ROLE;
      if (c.method === "POST" && c.path === "/admin/realms/vijor/users/u1/role-mappings/realm") return { status: 204 };
      return undefined;
    });
    const kc = new KeycloakAdminClient(env, log);
    const result = await kc.ensureUser({ email: "ana@x.test", firstName: "Ana", roles: ["cliente"], attributes: { accountId: "acc-1" } });
    expect(result).toEqual({ id: "u1", created: false });
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.body).toMatchObject({ username: "ana@x.test", email: "ana@x.test", firstName: "Ana", lastName: "Pérez", attributes: { other: ["keep"], accountId: ["acc-1"] } });
    expect(calls.find((c) => c.path.endsWith("/role-mappings/realm"))?.body).toEqual([{ id: "r1", name: "cliente" }]);
  });

  it("creates the user with e-mail, temporary password and attributes, then maps the role", async () => {
    const calls = stubFetch((c) => {
      if (c.method === "GET" && c.path.startsWith("/admin/realms/vijor/users?exact=true")) return { status: 200, json: [] };
      if (c.method === "POST" && c.path === "/admin/realms/vijor/users") return { status: 201, headers: { location: "http://kc/admin/realms/vijor/users/u3" } };
      if (c.method === "GET" && c.path === "/admin/realms/vijor/roles/cliente") return ROLE;
      if (c.method === "POST" && c.path === "/admin/realms/vijor/users/u3/role-mappings/realm") return { status: 204 };
      return undefined;
    });
    const kc = new KeycloakAdminClient(env, log);
    const result = await kc.ensureUser({ email: "nuevo@x.test", firstName: "Nuevo", lastName: "Cliente", roles: ["cliente"], attributes: { accountId: "acc-2" }, temporaryPassword: "Temp1234abcd" });
    expect(result).toEqual({ id: "u3", created: true });
    const post = calls.find((c) => c.method === "POST" && c.path === "/admin/realms/vijor/users");
    expect(post?.body).toMatchObject({ username: "nuevo@x.test", email: "nuevo@x.test", enabled: true, attributes: { accountId: ["acc-2"] }, credentials: [{ type: "password", value: "Temp1234abcd", temporary: true }], requiredActions: ["UPDATE_PASSWORD"] });
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("falls back to the username search when the create answers 409 (the e-mail is the username; old users may lack the e-mail)", async () => {
    let created = false;
    stubFetch((c) => {
      if (c.method === "GET" && c.path === "/admin/realms/vijor/users?exact=true&email=viejo%40x.test") return { status: 200, json: [] };
      if (c.method === "GET" && c.path === "/admin/realms/vijor/users?exact=true&username=viejo%40x.test") return { status: 200, json: created ? [{ id: "u2" }] : [] };
      if (c.method === "POST" && c.path === "/admin/realms/vijor/users") {
        created = true;
        return { status: 409, json: { errorMessage: "User exists with same username" } };
      }
      if (c.method === "GET" && c.path === "/admin/realms/vijor/roles/cliente") return ROLE;
      if (c.method === "POST" && c.path === "/admin/realms/vijor/users/u2/role-mappings/realm") return { status: 204 };
      return undefined;
    });
    const kc = new KeycloakAdminClient(env, log);
    await expect(kc.ensureUser({ email: "viejo@x.test", firstName: "Viejo", roles: ["cliente"] })).resolves.toEqual({ id: "u2", created: false });
  });

  it("simulated mode never talks to Keycloak", async () => {
    const calls = stubFetch(() => undefined);
    const kc = new KeycloakAdminClient({ ...env, KEYCLOAK_ADMIN_MODE: "simulated" }, log);
    const result = await kc.ensureUser({ email: "sim@x.test", firstName: "Sim", roles: ["cliente"] });
    expect(result.created).toBe(true);
    expect(result.id).toMatch(/^sim-/);
    expect(calls).toHaveLength(0);
  });
});
