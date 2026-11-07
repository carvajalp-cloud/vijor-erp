import { NextResponse } from "next/server";

import { accessToken, api, fromError } from "@/lib/api";
import { NO_STORE, problem, sessionExpired } from "@/lib/problem";
import { t } from "@/lib/t";
import type { Bootstrap, MeResponse, MeVisit, TicketListItem } from "@/lib/types";

/**
 * GET /api/sync/bootstrap (CONTRACT §10.3): mesa `GET /me`, `GET /me/visits` (mesa's default window: today 00:00
 * Panamá → +7 days) and `GET /me/tickets` in one answer `{ me, visits, tickets, fetchedAt }`, cached by the PWA in
 * IndexedDB. A user without a technician row (admin, coordinador) gets empty lists instead of mesa's 403.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NOTHING: [MeVisit[], TicketListItem[]] = [[], []];

export async function GET(): Promise<NextResponse> {
  const token = await accessToken();
  if (!token) return sessionExpired();
  const fetchedAt = new Date().toISOString();
  try {
    const me = await api<MeResponse>("mesa", "/me", { accessToken: token });
    const [visits, tickets] = me.technician
      ? await Promise.all([
          api<MeVisit[]>("mesa", "/me/visits", { accessToken: token }),
          api<TicketListItem[]>("mesa", "/me/tickets", { accessToken: token }),
        ])
      : NOTHING;
    if (!Array.isArray(me.roles) || !Array.isArray(visits) || !Array.isArray(tickets)) {
      const message = t.errors.unexpected_response;
      return problem(502, message, [{ path: "", code: "unexpected_response", message }]);
    }
    const body: Bootstrap = { me, visits, tickets, fetchedAt };
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    return fromError(err, "bootstrap");
  }
}
