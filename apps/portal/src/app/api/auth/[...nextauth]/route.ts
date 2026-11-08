import type { NextRequest } from "next/server";

import { handlers } from "@/auth";
import { withoutTokens } from "@/lib/auth-guards";

/**
 * Auth.js endpoints (Keycloak callback, sign-out, CSRF, session). `GET /api/auth/session` answers without the Keycloak
 * tokens: any script on the origin could read that answer, and the browser never holds a token (CONTRACT D2, §12.1).
 */
export const { POST } = handlers;

const SESSION_PATH = /\/api\/auth\/session\/?$/;

export async function GET(req: NextRequest): Promise<Response> {
  const res = await handlers.GET(req);
  return SESSION_PATH.test(req.nextUrl.pathname) ? withoutTokens(res) : res;
}
