/**
 * The middleware's decision, pure so it is unit-tested without Next.js (CONTRACT §12.1, F1.2; Phase 7 §13.3):
 * - `/login`, `/sin-acceso`, `/api/auth/*` pass (the public `/r/*` pages are outside the matcher);
 * - `/api/*` without a usable session → 401 JSON `session_expired` (never a redirect);
 * - pages without a session (or after a failed refresh) → `/login?callbackUrl=<path>`;
 * - a session without role `cliente`, without `accountId`, or holding a staff role → `/sin-acceso`
 *   (the services refuse such a user anyway, D4; the page says why instead of an error);
 * - `/api/*` of a signed-in user without portal access → 403 JSON;
 * - Phase 7 (D25, F6), only with `PORTAL_MFA_ENFORCED=true`: a customer session whose `acr` is not "mfa" →
 *   `/login?mfa=1&callbackUrl=<path>` (pages) or 401 JSON `mfa_requerido` (`/api/*`). Login and access checks come first.
 */
export const CUSTOMER_ROLE = "cliente";
export const STAFF_ROLES: readonly string[] = ["admin", "ventas", "tecnico", "coordinador", "contador"];
/** Phase 7: the `acr` of a session that signed in with the second factor (Keycloak `acr.loa.map` {"pwd":1,"mfa":2}). */
export const PORTAL_MFA_ACR = "mfa";

export interface SessionLike {
  accessToken?: string | undefined;
  roles?: readonly string[] | undefined;
  accountId?: string | null | undefined;
  error?: string | undefined;
  /** Phase 7: authentication context class of the access token ("pwd" | "mfa"); server-only. */
  acr?: string | undefined;
}

export interface RouteOptions {
  /** `PORTAL_MFA_ENFORCED` (read at run time by the caller, `mfaEnforced()`). */
  mfaEnforced?: boolean | undefined;
}

export type RouteDecision =
  | { kind: "pass" }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "login"; callbackUrl: string }
  | { kind: "noAccess" }
  | { kind: "mfa"; callbackUrl: string }
  | { kind: "mfaRequired" };

/** `PORTAL_MFA_ENFORCED`, read at run time on every call (never inlined at build time); default false. */
export function mfaEnforced(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env["PORTAL_MFA_ENFORCED"] === "true";
}

/** A portal customer: role `cliente`, an `accountId` and no staff role (D4). */
export function isPortalCustomer(session: SessionLike | null | undefined): boolean {
  const roles = session?.roles ?? [];
  return roles.includes(CUSTOMER_ROLE) && !!session?.accountId && !roles.some((r) => STAFF_ROLES.includes(r));
}

/** True when MFA is not enforced or the session signed in with the second factor. */
export function mfaSatisfied(session: SessionLike | null | undefined, enforced: boolean): boolean {
  return !enforced || session?.acr === PORTAL_MFA_ACR;
}

function usable(session: SessionLike | null | undefined): boolean {
  return !!session?.accessToken && !session.error;
}

const OPEN_PREFIXES = ["/login", "/sin-acceso", "/api/auth"];

/**
 * Phase 13: the public document pages moved from apps/web (tokenized links sent by WhatsApp or e-mail; the token is
 * checked by ventas or facturacion). They need no session. `/api/facturas/<id>` (tokenized) is public, while the
 * customer's `/api/facturas/<id>/pdf` stays behind the session, so the API rules match whole paths.
 */
const PUBLIC_DOCUMENT_PAGES = /^\/(cotizacion|firma|factura|cobro-automatico|agenda)\/[^/]+$/;
const PUBLIC_DOCUMENT_API = /^\/api\/(cotizaciones|contratos|facturas|cobro-automatico|visitas)\/[^/]+$|^\/api\/(visitas|disponibilidad)$/;

/** True for the public document pages and their route handlers (no session, no redirect to /login). */
export function isPublicDocument(pathname: string): boolean {
  return PUBLIC_DOCUMENT_PAGES.test(pathname) || PUBLIC_DOCUMENT_API.test(pathname);
}

export function routeDecision(pathname: string, search: string, session: SessionLike | null | undefined, opts?: RouteOptions): RouteDecision {
  if (OPEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return { kind: "pass" };
  if (isPublicDocument(pathname)) return { kind: "pass" };
  const enforced = opts?.mfaEnforced === true;
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    if (!usable(session)) return { kind: "unauthorized" };
    if (!isPortalCustomer(session)) return { kind: "forbidden" };
    return mfaSatisfied(session, enforced) ? { kind: "pass" } : { kind: "mfaRequired" };
  }
  if (!usable(session)) return { kind: "login", callbackUrl: `${pathname}${search}` };
  if (!isPortalCustomer(session)) return { kind: "noAccess" };
  return mfaSatisfied(session, enforced) ? { kind: "pass" } : { kind: "mfa", callbackUrl: `${pathname}${search}` };
}
