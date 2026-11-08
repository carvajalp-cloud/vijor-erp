/**
 * The middleware's decision, pure so it is unit-tested without Next.js (CONTRACT §12.1, F1.2):
 * - `/login`, `/sin-acceso`, `/api/auth/*` pass (the public `/r/*` pages are outside the matcher);
 * - `/api/*` without a usable session → 401 JSON `session_expired` (never a redirect);
 * - pages without a session (or after a failed refresh) → `/login?callbackUrl=<path>`;
 * - a session without role `cliente`, without `accountId`, or holding a staff role → `/sin-acceso`
 *   (the services refuse such a user anyway, D4; the page says why instead of an error);
 * - `/api/*` of a signed-in user without portal access → 403 JSON.
 */
export const CUSTOMER_ROLE = "cliente";
export const STAFF_ROLES: readonly string[] = ["admin", "ventas", "tecnico", "coordinador", "contador"];

export interface SessionLike {
  accessToken?: string | undefined;
  roles?: readonly string[] | undefined;
  accountId?: string | null | undefined;
  error?: string | undefined;
}

export type RouteDecision = { kind: "pass" } | { kind: "unauthorized" } | { kind: "forbidden" } | { kind: "login"; callbackUrl: string } | { kind: "noAccess" };

/** A portal customer: role `cliente`, an `accountId` and no staff role (D4). */
export function isPortalCustomer(session: SessionLike | null | undefined): boolean {
  const roles = session?.roles ?? [];
  return roles.includes(CUSTOMER_ROLE) && !!session?.accountId && !roles.some((r) => STAFF_ROLES.includes(r));
}

function usable(session: SessionLike | null | undefined): boolean {
  return !!session?.accessToken && !session.error;
}

const OPEN_PREFIXES = ["/login", "/sin-acceso", "/api/auth"];

export function routeDecision(pathname: string, search: string, session: SessionLike | null | undefined): RouteDecision {
  if (OPEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return { kind: "pass" };
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    if (!usable(session)) return { kind: "unauthorized" };
    return isPortalCustomer(session) ? { kind: "pass" } : { kind: "forbidden" };
  }
  if (!usable(session)) return { kind: "login", callbackUrl: `${pathname}${search}` };
  return isPortalCustomer(session) ? { kind: "pass" } : { kind: "noAccess" };
}
