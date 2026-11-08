import { NextResponse } from "next/server";

import { t } from "./t";

/** One entry of a problem body's `errors` (machine `code`, Spanish `message`). */
export interface ProblemItem {
  path: string;
  code?: string | undefined;
  message: string;
}

/** Every answer of the portal's own API: never stored by the browser or a proxy. */
export const NO_STORE: Readonly<Record<string, string>> = { "cache-control": "no-store" };

export function problem(status: number, detail: string, errors: readonly ProblemItem[] = []): NextResponse {
  return NextResponse.json({ status, detail, errors }, { status, headers: NO_STORE });
}

/** 401 of the middleware and the route handlers (F1.2): never a redirect for `/api/*`. */
export function sessionExpired(): NextResponse {
  return problem(401, t("common.sessionExpired"), [{ path: "", code: "session_expired", message: t("common.sessionExpired") }]);
}

/** 403 for a signed-in user that is not a portal customer (staff, no accountId). */
export function noAccess(): NextResponse {
  return problem(403, t("common.noAccess"), [{ path: "", code: "solo_clientes", message: t("common.noAccess") }]);
}

/**
 * Phase 7 (CONTRACT §16): the text of the 401 `mfa_requerido`, verbatim from the contract and equal to the kit's
 * `portalAccountOf` 403 (packages/service-kit/src/auth/portal.ts); not a `messages` key (only the four `login.mfa*`
 * keys were added in Phase 7).
 */
export const MFA_REQUERIDO = "Necesitas entrar con verificación en dos pasos.";

/**
 * 401 of the middleware and the route handlers when `PORTAL_MFA_ENFORCED=true` and the session's `acr` is not "mfa"
 * (§13.3). Body = the contract's `{ code, message }` plus the portal's usual problem fields (`status`, `detail`,
 * `errors`) so the client components read it like every other answer.
 */
export function mfaRequired(): NextResponse {
  return NextResponse.json(
    { status: 401, code: "mfa_requerido", message: MFA_REQUERIDO, detail: MFA_REQUERIDO, errors: [{ path: "", code: "mfa_requerido", message: MFA_REQUERIDO }] },
    { status: 401, headers: NO_STORE },
  );
}

/** 404 for an id that is not a uuid or that the service does not know for this account. */
export function notFoundProblem(): NextResponse {
  return problem(404, t("common.notFound"), [{ path: "", code: "no_encontrado", message: t("common.notFound") }]);
}

/** 400 from zod issues. */
export function invalidData(issues: readonly { path: readonly (string | number)[]; code: string; message: string }[]): NextResponse {
  const errors: ProblemItem[] = issues.map((i) => ({ path: i.path.join("."), code: i.code, message: i.message }));
  return problem(400, t("common.invalidData"), errors.length ? errors : [{ path: "", code: "invalid_body", message: t("common.invalidData") }]);
}

