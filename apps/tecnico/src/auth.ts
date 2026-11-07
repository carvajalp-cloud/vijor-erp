import NextAuth, { type DefaultSession, type NextAuthConfig } from "next-auth";
import type { JWT } from "next-auth/jwt";
import Keycloak from "next-auth/providers/keycloak";

declare module "next-auth" {
  interface Session {
    /** Server code only (`auth()` in the route handlers); the `GET /api/auth/session` answer drops it (auth-guards.ts). */
    accessToken?: string | undefined;
    roles: string[];
    /** Set when the Keycloak refresh failed: route handlers answer 401 and the queue waits for a new login. */
    error?: "RefreshFailed" | undefined;
    user: DefaultSession["user"];
  }
}
declare module "next-auth/jwt" {
  interface JWT {
    accessToken?: string | undefined;
    refreshToken?: string | undefined;
    expiresAt?: number | undefined;
    roles?: string[] | undefined;
    error?: "RefreshFailed" | undefined;
  }
}

const issuer = process.env["AUTH_KEYCLOAK_ISSUER"] ?? "http://localhost:8080/realms/vijor";
const clientId = process.env["AUTH_KEYCLOAK_ID"] ?? "tecnico";

/** Roles allowed into the technician app (CONTRACT §10.2); mesa still enforces every permission itself. */
export const APP_ROLES: readonly string[] = ["tecnico", "admin", "coordinador"];

export function hasAppRole(roles: readonly string[] | undefined): boolean {
  return roles?.some((r) => APP_ROLES.includes(r)) ?? false;
}

// erp (3101) and tecnico (3103) share the host `localhost` in dev and cookies ignore ports: own names (trap #35),
// with the `__Secure-` prefix whenever the app is served over https.
const secure = (process.env["AUTH_URL"] ?? "").startsWith("https://");
const prefix = secure ? "__Secure-" : "";
const opts = { httpOnly: true, sameSite: "lax" as const, path: "/", secure };

const authDebug = process.env["AUTH_DEBUG"] === "true";
const logger: NonNullable<NextAuthConfig["logger"]> = {
  error: (error) => {
    // Auth.js hides the provider's reason behind OAuthCallbackError; the cause chain says what really failed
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

/**
 * Keycloak SSO (ADR-0005): public client `tecnico`, PKCE, roles from the `roles` claim. `prompt=login` asks for the
 * credentials on every sign-in (shared devices). The access token stays on the server: route handlers forward it to mesa,
 * and Auth.js's own `GET /api/auth/session` answers without it (src/app/api/auth/[...nextauth]/route.ts).
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  debug: authDebug,
  logger,
  session: { strategy: "jwt" },
  cookies: {
    sessionToken: { name: `${prefix}tecnico.session-token`, options: opts },
    callbackUrl: { name: `${prefix}tecnico.callback-url`, options: { sameSite: "lax" as const, path: "/", secure } },
    csrfToken: { name: `${prefix}tecnico.csrf-token`, options: opts },
    pkceCodeVerifier: { name: `${prefix}tecnico.pkce.code_verifier`, options: { ...opts, maxAge: 900 } },
    state: { name: `${prefix}tecnico.state`, options: { ...opts, maxAge: 900 } },
    nonce: { name: `${prefix}tecnico.nonce`, options: opts },
  },
  providers: [
    Keycloak({
      clientId,
      clientSecret: "",
      issuer,
      client: { token_endpoint_auth_method: "none" },
      checks: ["pkce", "state"],
      authorization: { params: { scope: "openid profile email", prompt: "login" } },
      profile(profile: { sub: string; name?: string; preferred_username?: string; email?: string; roles?: string[] }) {
        return { id: profile.sub, name: profile.name ?? profile.preferred_username ?? profile.email ?? profile.sub, email: profile.email ?? null };
      },
    }),
  ],
  callbacks: {
    jwt: async ({ token, account, profile }) => {
      if (account) {
        token.accessToken = account.access_token;
        token.refreshToken = account.refresh_token;
        token.expiresAt = account.expires_at;
        token.roles = (profile as { roles?: string[] } | undefined)?.roles ?? decodeRoles(account.access_token);
        return token;
      }
      if (token.expiresAt && Date.now() / 1000 < token.expiresAt - 30) return token;
      return refresh(token);
    },
    session: ({ session, token }) => {
      session.accessToken = token.accessToken;
      session.roles = token.roles ?? [];
      session.error = token.error;
      return session;
    },
  },
  pages: { signIn: "/login" },
});

/** Edge-safe (middleware): no Buffer. */
function decodeRoles(accessToken: string | undefined): string[] {
  try {
    if (!accessToken) return [];
    const b64 = (accessToken.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(decodeURIComponent(Array.from(atob(b64), (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`).join(""))) as { roles?: string[]; realm_access?: { roles?: string[] } };
    return payload.roles ?? payload.realm_access?.roles ?? [];
  } catch {
    return [];
  }
}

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
    return { ...token, accessToken: json.access_token, refreshToken: json.refresh_token ?? token.refreshToken, expiresAt: Math.floor(Date.now() / 1000) + json.expires_in, roles: decodeRoles(json.access_token), error: undefined };
  } catch {
    return { ...token, error: "RefreshFailed" };
  }
}
