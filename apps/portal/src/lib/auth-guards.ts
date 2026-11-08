import { type SessionLike, mfaEnforced, mfaSatisfied } from "./route-decision";

/**
 * Guards around Auth.js (copied from apps/tecnico, CONTRACT §12.1), pure so they are unit-tested without Next.js:
 * - `safeCallbackUrl`: the page `/login?callbackUrl=` opens after the login, only ever a path of this app;
 * - `withoutTokens`: Auth.js's own `GET /api/auth/session` answer without the Keycloak tokens (and the `acr`), which
 *   stay on the server (`auth()` hands them to the route handlers; the browser never holds one, D2);
 * - `requireMfa` (Phase 7, §13.3): defence in depth for the `(portal)` layout and route handlers when the middleware's
 *   environment differs.
 */

const BASE = "http://portal.invalid";

/** Fields of the Auth.js session that only server code may read. */
const SERVER_ONLY: ReadonlySet<string> = new Set(["accessToken", "refreshToken", "idToken", "acr"]);

function hasControlOrBackslash(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/**
 * A same-origin path, else "/". `redirect()` writes the value into `Location` as is and browsers read a backslash as
 * a slash, so "/\evil.example" (like "//evil.example") would leave the app — an open redirect to a fake login page.
 * Absolute URLs, control characters and `/login` itself (a redirect loop for a signed-in customer) fall back to "/".
 */
export function safeCallbackUrl(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || hasControlOrBackslash(value)) return "/";
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return "/";
  }
  if (url.origin !== BASE || url.pathname === "/login" || url.pathname.startsWith("/login/")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The session answer without the server-only fields; status, headers and every `Set-Cookie` (Auth.js re-signs the
 * session cookie on each read) are kept. An answer without such a field is returned untouched.
 */
export async function withoutTokens(res: Response): Promise<Response> {
  const body: unknown = await res
    .clone()
    .json()
    .catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return res;
  const entries = Object.entries(body as Record<string, unknown>);
  if (!entries.some(([key]) => SERVER_ONLY.has(key))) return res;
  const headers = new Headers();
  res.headers.forEach((value, key) => {
    if (key !== "set-cookie" && key !== "content-length") headers.set(key, value);
  });
  for (const cookie of res.headers.getSetCookie()) headers.append("set-cookie", cookie);
  const safe = Object.fromEntries(entries.filter(([key]) => !SERVER_ONLY.has(key)));
  return new Response(JSON.stringify(safe), { status: res.status, statusText: res.statusText, headers });
}

/**
 * Phase 7 (D25, §13.3): true when the session may use the portal — `PORTAL_MFA_ENFORCED` is not "true" (read at run
 * time) or the session's `acr` is "mfa". The `(portal)` layout redirects to `/login?mfa=1` and a route handler answers
 * `mfaRequired()` (401 `mfa_requerido`) when it is false.
 */
export function requireMfa(session: Pick<SessionLike, "acr"> | null | undefined, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return mfaSatisfied(session, mfaEnforced(env));
}
