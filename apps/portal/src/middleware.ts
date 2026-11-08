import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { mfaRequired, noAccess, sessionExpired } from "@/lib/problem";
import { mfaEnforced, routeDecision } from "@/lib/route-decision";

/**
 * CONTRACT §12.1 / F1.2 (decision in `routeDecision`, unit-tested): `/login`, `/sin-acceso`, `/api/auth/*` pass;
 * `/api/*` without a usable session → 401 JSON (never a redirect); pages without a session → `/login?callbackUrl=`;
 * a user that is not a portal customer → `/sin-acceso`. The public report link `/r/*` and the public preferences page
 * and handler (`/preferencias/*`, `/api/preferencias/*`, Phase 6 §5.5) are outside the matcher.
 * Phase 7 (§13.3): with `PORTAL_MFA_ENFORCED=true` (read at run time) a customer session without `acr=mfa` goes to
 * `/login?mfa=1&callbackUrl=` (pages) or gets 401 JSON `mfa_requerido` (`/api/*`).
 */
export default auth((req) => {
  const { pathname, search } = req.nextUrl;
  const decision = routeDecision(pathname, search, req.auth, { mfaEnforced: mfaEnforced() });
  switch (decision.kind) {
    case "pass":
      return;
    case "unauthorized":
      return sessionExpired();
    case "forbidden":
      return noAccess();
    case "mfaRequired":
      return mfaRequired();
    case "noAccess":
      return NextResponse.redirect(new URL("/sin-acceso", req.nextUrl.origin));
    case "login": {
      const url = new URL("/login", req.nextUrl.origin);
      url.searchParams.set("callbackUrl", decision.callbackUrl);
      return NextResponse.redirect(url);
    }
    case "mfa": {
      const url = new URL("/login", req.nextUrl.origin);
      url.searchParams.set("mfa", "1");
      url.searchParams.set("callbackUrl", decision.callbackUrl);
      return NextResponse.redirect(url);
    }
  }
});

export const config = { matcher: ["/((?!_next/|favicon.ico|r/|preferencias/|api/preferencias/).*)"] };
