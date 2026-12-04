import { auth } from "@/auth";

/** Every page needs a live session except the login page and the auth routes (an expired Keycloak session → /login, never an empty ERP). */
export default auth((req) => {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/login") || pathname.startsWith("/api/auth")) return;
  if (!req.auth || req.auth.roles.length === 0 || req.auth.error === "RefreshFailed") {
    const url = new URL("/login", req.nextUrl.origin);
    url.searchParams.set("callbackUrl", pathname);
    return Response.redirect(url);
  }
});

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
