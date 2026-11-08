import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { noAccess, sessionExpired } from "@/lib/problem";
import { routeDecision } from "@/lib/route-decision";

/**
 * CONTRACT §12.1 / F1.2 (decision in `routeDecision`, unit-tested): `/login`, `/sin-acceso`, `/api/auth/*` pass;
 * `/api/*` without a usable session → 401 JSON (never a redirect); pages without a session → `/login?callbackUrl=`;
 * a user that is not a portal customer → `/sin-acceso`. The public report link `/r/*` and the public preferences page
 * and handler (`/preferencias/*`, `/api/preferencias/*`, Phase 6 §5.5) are outside the matcher.
 */
export default auth((req) => {
  const { pathname, search } = req.nextUrl;
  const decision = routeDecision(pathname, search, req.auth);
  switch (decision.kind) {
    case "pass":
      return;
    case "unauthorized":
      return sessionExpired();
    case "forbidden":
      return noAccess();
    case "noAccess":
      return NextResponse.redirect(new URL("/sin-acceso", req.nextUrl.origin));
    case "login": {
      const url = new URL("/login", req.nextUrl.origin);
      url.searchParams.set("callbackUrl", decision.callbackUrl);
      return NextResponse.redirect(url);
    }
  }
});

export const config = { matcher: ["/((?!_next/|favicon.ico|r/|preferencias/|api/preferencias/).*)"] };
