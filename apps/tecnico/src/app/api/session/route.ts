import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { NO_STORE } from "@/lib/problem";
import type { SessionInfo } from "@/lib/types";

/**
 * GET /api/session (CONTRACT §10.3): who is signed in, for /cuenta. Never the token. Without a usable session the
 * middleware already answered 401 `session_expired`; this handler only describes a live one.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const session = await auth();
  const body: SessionInfo = {
    authenticated: !!session?.accessToken && !session.error,
    name: session?.user?.name ?? null,
    email: session?.user?.email ?? null,
    roles: session?.roles ?? [],
    error: session?.error ?? null,
  };
  return NextResponse.json(body, { headers: NO_STORE });
}
