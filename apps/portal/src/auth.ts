import NextAuth, { type DefaultSession, type NextAuthConfig } from "next-auth";
import type { JWT } from "next-auth/jwt";
import Keycloak from "next-auth/providers/keycloak";

import { accountIdOf, acrOf, decodeClaims, devAcr, rolesOf } from "@/lib/dev-identity";
import { PORTAL_MFA_ACR, mfaEnforced } from "@/lib/route-decision";

declare module "next-auth" {
  interface Session {
    /** Server code only (`auth()` in pages and route handlers); `GET /api/auth/session` drops it (auth-guards.ts). */
    accessToken?: string | undefined;
    roles: string[];
    /** The customer's ERP account (`accountId` claim of the vijor-account scope); null for staff users. */
    accountId: string | null;
    /** Keycloak subject (the dev identity header's `sub`). */
    sub?: string | undefined;
    /** Set when the Keycloak refresh failed: pages go to /login, route handlers answer 401. */
    error?: "RefreshFailed" | undefined;
    /** Phase 7: `acr` of the access token ("pwd" | "mfa"); server code only (dropped from `GET /api/auth/session`). */
    acr?: string | undefined;
    user: DefaultSession["user"];
  }
}
declare module "next-auth/jwt" {
  interface JWT {
    accessToken?: string | undefined;
    refreshToken?: string | undefined;
    expiresAt?: number | undefined;
    roles?: string[] | undefined;
    accountId?: string | null | undefined;
    error?: "RefreshFailed" | undefined;
    /** Phase 7: `acr` claim of the access token, kept at sign-in and after every refresh. */
    acr?: string | undefined;
  }
}

const issuer = process.env["AUTH_KEYCLOAK_ISSUER"] ?? "http://localhost:8080/realms/vijor";
const clientId = process.env["AUTH_KEYCLOAK_ID"] ?? "portal";
const reportesUrl = process.env["REPORTES_URL"] ?? "http://localhost:3019";

/** Role of the portal (CONTRACT §12.1); every service still checks `@PortalAccount()` itself (D3, D4). */
export const APP_ROLES: readonly string[] = ["cliente"];

// erp (3101), portal (3102) and tecnico (3103) share the host `localhost` in dev and cookies ignore ports: own names,
// with the `__Secure-` prefix whenever the portal is served over https (F1.1).
const secure = (process.env["AUTH_URL"] ?? "").startsWith("https://");
const prefix = secure ? "__Secure-" : "";
const opts = { httpOnly: true, sameSite: "lax" as const, path: "/", secure };

const authDebug = process.env["AUTH_DEBUG"] === "true";
const logger: NonNullable<NextAuthConfig["logger"]> = {
  error: (error) => {
    const chain: string[] = [];
    let e: unknown = error;
    while (e instanceof Error) {
      chain.push(`${e.name}: ${e.message}`);
      e = e.cause;
    }
    console.error("[auth][error]", chain.join(" ← "));
  },
  warn: (code) => console.warn("[auth][warn]", code),
};
// Auth.js installs a given `logger.debug` even with `debug: false`, and its debug output carries the tokens.
if (authDebug) logger.debug = (message, metadata) => console.debug("[auth][debug]", message, metadata ?? "");

/** Base64url JSON of the dev identity (F1.4), edge-safe (no Buffer: auth.ts is also loaded by the middleware). */
function devHeaderOf(claims: Record<string, unknown>, accountId: string): string | null {
  if (process.env["PORTAL_DEV_IDENTITY"] !== "true" || typeof claims["sub"] !== "string") return null;
  const name = typeof claims["name"] === "string" ? claims["name"].slice(0, 120) : undefined;
  const email = typeof claims["email"] === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims["email"]) ? claims["email"] : undefined;
  const acr = devAcr(claims["acr"]);
  const json = JSON.stringify({ sub: claims["sub"].slice(0, 120), ...(name ? { name } : {}), ...(email ? { email } : {}), roles: ["cliente"], accountId, clientId: "portal", ...(acr ? { acr } : {}) });
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** F1.3: reportes `POST /portal/sessions` (portal_login row), best effort, 3-s timeout, only for portal customers. */
async function recordSignIn(accessToken: string | undefined): Promise<void> {
  if (!accessToken) return;
  const claims = decodeClaims(accessToken);
  const roles = rolesOf(claims);
  const accountId = accountIdOf(claims);
  if (!accountId || !roles.includes("cliente")) return;
  const dev = devHeaderOf(claims, accountId);
  try {
    await fetch(`${reportesUrl}/api/v1/portal/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, ...(dev ? { "x-vijor-dev-user": dev } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    console.warn("[portal] sign-in not recorded (reportes unavailable)");
  }
}

/**
 * Phase 7 (D25, F6): the authorization parameters of the Keycloak request. With `PORTAL_MFA_ENFORCED=true` (read
 * from `process.env` when the server starts, never at build time) the portal asks for `acr_values=mfa`, so Keycloak's
 * flow `portal browser` adds the OTP step (level 2); otherwise the request is the Phase-6 one (password only, client
 * `default.acr.values` = pwd). The login page passes `acr_values` again on every `signIn`, read at that moment.
 */
export function authorizationParams(env: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  return { scope: "openid profile email", ...(mfaEnforced(env) ? { acr_values: PORTAL_MFA_ACR } : {}) };
}

/**
 * Keycloak SSO (ADR-0005): public client `portal`, PKCE, scope `openid profile email` (the `vijor-account` default
 * scope adds `accountId` and `roles`; the `acr` scope adds `acr`). The access token and its `acr` stay on the server;
 * Auth.js's own `GET /api/auth/session` answers without them (src/app/api/auth/[...nextauth]/route.ts).
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  debug: authDebug,
  logger,
  session: { strategy: "jwt" },
  cookies: {
    sessionToken: { name: `${prefix}portal.session-token`, options: opts },
    callbackUrl: { name: `${prefix}portal.callback-url`, options: { sameSite: "lax" as const, path: "/", secure } },
    csrfToken: { name: `${prefix}portal.csrf-token`, options: opts },
    pkceCodeVerifier: { name: `${prefix}portal.pkce.code_verifier`, options: { ...opts, maxAge: 900 } },
    state: { name: `${prefix}portal.state`, options: { ...opts, maxAge: 900 } },
    nonce: { name: `${prefix}portal.nonce`, options: opts },
  },
  providers: [
    Keycloak({
      clientId,
      clientSecret: "",
      issuer,
      client: { token_endpoint_auth_method: "none" },
      checks: ["pkce", "state"],
      authorization: { params: authorizationParams() },
      profile(profile: { sub: string; name?: string; preferred_username?: string; email?: string }) {
        return { id: profile.sub, name: profile.name ?? profile.preferred_username ?? profile.email ?? profile.sub, email: profile.email ?? null };
      },
    }),
  ],
  events: {
    signIn: async ({ account }) => {
      await recordSignIn(account?.access_token);
    },
  },
  callbacks: {
    jwt: async ({ token, account }) => {
      if (account) {
        const claims = decodeClaims(account.access_token);
        token.accessToken = account.access_token;
        token.refreshToken = account.refresh_token;
        token.expiresAt = account.expires_at;
        token.roles = rolesOf(claims);
        token.accountId = accountIdOf(claims);
        token.acr = acrOf(claims);
        return token;
      }
      if (token.expiresAt && Date.now() / 1000 < token.expiresAt - 30) return token;
      return refresh(token);
    },
    session: ({ session, token }) => {
      session.accessToken = token.accessToken;
      session.roles = token.roles ?? [];
      session.accountId = token.accountId ?? null;
      session.sub = token.sub;
      session.error = token.error;
      session.acr = token.acr;
      return session;
    },
  },
  pages: { signIn: "/login" },
});

async function refresh(token: JWT): Promise<JWT> {
  if (!token.refreshToken) return { ...token, error: "RefreshFailed" };
  try {
    const res = await fetch(`${issuer}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: token.refreshToken }),
    });
    if (!res.ok) throw new Error(String(res.status));
    const json = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
    const claims = decodeClaims(json.access_token);
    return {
      ...token,
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? token.refreshToken,
      expiresAt: Math.floor(Date.now() / 1000) + json.expires_in,
      roles: rolesOf(claims),
      accountId: accountIdOf(claims),
      acr: acrOf(claims),
      error: undefined,
    };
  } catch {
    return { ...token, error: "RefreshFailed" };
  }
}
