import { describe, expect, it } from "vitest";

import { safeCallbackUrl, withoutTokens } from "./auth-guards";

describe("safeCallbackUrl (CONTRACT §10.2 /login?callbackUrl=)", () => {
  it.each([
    ["/visita?id=0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01", "/visita?id=0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01"],
    ["/pendientes", "/pendientes"],
    ["/ticket?id=x#resolver", "/ticket?id=x#resolver"],
    ["/../cuenta", "/cuenta"],
    // an encoded backslash stays a path segment of this app
    ["/%5Cevil.example", "/%5Cevil.example"],
  ])("keeps the app path %s", (value, expected) => {
    expect(safeCallbackUrl(value)).toBe(expected);
  });

  it.each([
    undefined,
    null,
    "",
    "visita",
    "https://evil.example/login",
    "//evil.example",
    "/\\evil.example",
    "/\\/evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/login",
    "/login?callbackUrl=/cuenta",
  ])("refuses %j (open redirect or loop)", (value) => {
    expect(safeCallbackUrl(value)).toBe("/");
  });
});

describe("withoutTokens (GET /api/auth/session; the browser never holds a Keycloak token, §10.3)", () => {
  const session = {
    user: { name: "TEST Técnico", email: "tecnico@vijor.test" },
    expires: "2026-12-07T14:00:00.000Z",
    accessToken: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln",
    roles: ["tecnico"],
  };

  function authAnswer(body: unknown): Response {
    const headers = new Headers({ "content-type": "application/json", "cache-control": "private, no-cache, no-store", "content-length": "999" });
    headers.append("set-cookie", "tecnico.session-token.0=abc; Path=/; HttpOnly; SameSite=Lax");
    headers.append("set-cookie", "tecnico.session-token.1=def; Path=/; HttpOnly; SameSite=Lax");
    return new Response(JSON.stringify(body), { status: 200, headers });
  }

  it("drops the token and keeps the status, the headers and every cookie", async () => {
    const out = await withoutTokens(authAnswer({ ...session, refreshToken: "eyJyZWZyZXNoIn0", idToken: "eyJpZCJ9" }));
    const text = await out.text();
    expect(out.status).toBe(200);
    expect(text).not.toMatch(/eyJ|accessToken|refreshToken|idToken/);
    expect(JSON.parse(text)).toEqual({ user: session.user, expires: session.expires, roles: ["tecnico"] });
    expect(out.headers.get("content-type")).toBe("application/json");
    expect(out.headers.get("cache-control")).toBe("private, no-cache, no-store");
    expect(out.headers.get("content-length")).toBeNull();
    expect(out.headers.getSetCookie()).toEqual([
      "tecnico.session-token.0=abc; Path=/; HttpOnly; SameSite=Lax",
      "tecnico.session-token.1=def; Path=/; HttpOnly; SameSite=Lax",
    ]);
  });

  it("returns an answer without a token untouched (signed out, or not JSON)", async () => {
    const signedOut = authAnswer(null);
    expect(await withoutTokens(signedOut)).toBe(signedOut);
    const plain = new Response("ok", { status: 200 });
    expect(await withoutTokens(plain)).toBe(plain);
    const { accessToken: _token, ...noToken } = session;
    const clean = authAnswer(noToken);
    expect(await withoutTokens(clean)).toBe(clean);
  });
});
