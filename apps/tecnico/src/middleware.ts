import { NextResponse } from "next/server";

import { auth, hasAppRole } from "@/auth";
import { sessionExpired } from "@/lib/problem";

/**
 * CONTRACT §10.2. `/login` and `/api/auth/*` pass. Any other `/api/*` without a usable session gets a 401 JSON and
 * never a redirect (a queued request must never "succeed" on the login page). Pages without a session, with a
 * failed refresh or without a technician role go to `/login?callbackUrl=`. The PWA assets (sw.js, manifest, icons,
 * /offline) are outside the matcher: a redirected sw.js would fail its registration.
 */
export default auth((req) => {
  const { pathname, search } = req.nextUrl;
  if (pathname.startsWith("/login") || pathname.startsWith("/api/auth")) return;
  const session = req.auth;
  if (pathname.startsWith("/api/")) {
    if (!session?.accessToken || session.error) return sessionExpired();
    return;
  }
  if (!session || session.error || !hasAppRole(session.roles)) {
    const url = new URL("/login", req.nextUrl.origin);
    url.searchParams.set("callbackUrl", `${pathname}${search}`);
    return NextResponse.redirect(url);
  }
});

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons|offline).*)"] };
