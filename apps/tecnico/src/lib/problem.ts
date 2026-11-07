import { NextResponse } from "next/server";

import { t } from "./t";

/** One entry of a problem body's `errors` (CONTRACT C4: machine `code`, Spanish `message`). */
export interface ProblemItem {
  path: string;
  code?: string | undefined;
  message: string;
}

/** Every answer of the app's own API: never stored by the browser, a proxy or the service worker (trap #55). */
export const NO_STORE: Readonly<Record<string, string>> = { "cache-control": "no-store" };

export function problem(status: number, detail: string, errors: readonly ProblemItem[] = []): NextResponse {
  return NextResponse.json({ status, detail, errors }, { status, headers: NO_STORE });
}

/** 401 of the middleware and the route handlers (CONTRACT §10.2): the queue stops and waits for a new login. */
export function sessionExpired(): NextResponse {
  return problem(401, "sesión vencida", [{ path: "", code: "session_expired", message: "Inicia sesión de nuevo" }]);
}

/** 400 for a route `[id]` that is not a uuid (CONTRACT §10.3 checks `/^[0-9a-f-]{36}$/`). */
export function invalidId(): NextResponse {
  return problem(400, "datos inválidos", [{ path: "id", code: "invalid_id", message: t.errors.invalid_id }]);
}

/** 404 for a `[op]` the route does not forward (the queue marks the item failed). */
export function unknownRoute(): NextResponse {
  return problem(404, "no encontrado", [{ path: "op", code: "not_found", message: t.errors.not_found }]);
}

/** 400 `{ status, detail: "datos inválidos", errors }` from zod issues (CONTRACT §10.3). */
export function invalidData(issues: readonly { path: readonly (string | number)[]; code: string; message: string }[]): NextResponse {
  const errors: ProblemItem[] = issues.map((i) => ({ path: i.path.join("."), code: i.code, message: i.message }));
  return problem(400, "datos inválidos", errors.length ? errors : [{ path: "", code: "invalid_body", message: t.errors.invalid_body }]);
}
