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

/** 404 for an id that is not a uuid or that the service does not know for this account. */
export function notFoundProblem(): NextResponse {
  return problem(404, t("common.notFound"), [{ path: "", code: "no_encontrado", message: t("common.notFound") }]);
}

/** 400 from zod issues. */
export function invalidData(issues: readonly { path: readonly (string | number)[]; code: string; message: string }[]): NextResponse {
  const errors: ProblemItem[] = issues.map((i) => ({ path: i.path.join("."), code: i.code, message: i.message }));
  return problem(400, t("common.invalidData"), errors.length ? errors : [{ path: "", code: "invalid_body", message: t("common.invalidData") }]);
}

