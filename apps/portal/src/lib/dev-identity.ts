/**
 * Dev identity header (CONTRACT D5, F1.4). The dev services run with AUTH_DISABLED=true and ignore bearer tokens; with
 * `PORTAL_DEV_IDENTITY=true` (dev server only) the portal also sends `x-vijor-dev-user` = base64url JSON
 * `{ sub, name?, email?, roles: ["cliente"], accountId, clientId: "portal" }` built from the session. The kit honours it
 * only under AUTH_DISABLED; staging/prod never set the variable. Server code only (Buffer).
 */
export const DEV_USER_HEADER = "x-vijor-dev-user";

export interface PortalIdentity {
  sub: string;
  name?: string | null | undefined;
  email?: string | null | undefined;
  accountId: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function devIdentityEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env["PORTAL_DEV_IDENTITY"] === "true";
}

/** The header value, or null when the identity cannot pass the kit's strict schema (no sub, no valid accountId). */
export function encodeDevUser(identity: PortalIdentity): string | null {
  const sub = identity.sub.trim().slice(0, 120);
  if (!sub || !UUID.test(identity.accountId)) return null;
  const name = identity.name?.trim().slice(0, 120);
  const email = identity.email?.trim();
  const user = {
    sub,
    ...(name ? { name } : {}),
    ...(email && EMAIL.test(email) && email.length <= 200 ? { email } : {}),
    roles: ["cliente"],
    accountId: identity.accountId,
    clientId: "portal",
  };
  return Buffer.from(JSON.stringify(user), "utf8").toString("base64url");
}

/** Claims of a Keycloak access token (no signature check: the services verify it; the portal only reads its own token). */
export function decodeClaims(accessToken: string | undefined): Record<string, unknown> {
  try {
    if (!accessToken) return {};
    const b64 = (accessToken.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      Array.from(atob(b64), (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`).join(""),
    );
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `roles` (flat claim of the vijor-account scope) or `realm_access.roles`. */
export function rolesOf(claims: Record<string, unknown>): string[] {
  const flat = claims["roles"];
  if (Array.isArray(flat)) return flat.filter((r): r is string => typeof r === "string");
  const realm = claims["realm_access"];
  const roles = realm && typeof realm === "object" ? (realm as { roles?: unknown }).roles : undefined;
  return Array.isArray(roles) ? roles.filter((r): r is string => typeof r === "string") : [];
}

/** The `accountId` claim when it is a uuid, else null. */
export function accountIdOf(claims: Record<string, unknown>): string | null {
  const v = claims["accountId"];
  return typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null;
}
