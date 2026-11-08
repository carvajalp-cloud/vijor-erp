import { clientIp, failedLookups } from "@/lib/failed-lookups";
import { isPreferenceToken, optOutPreference } from "@/lib/mercadeo";
import { t } from "@/lib/t";

/**
 * POST /api/preferencias/[token] (CONTRACT D25, F7, §5.5) — public, no session read or set (outside the middleware
 * matcher). Two callers:
 * - the "Confirmar" form of `/preferencias/<token>` → 303 to `/preferencias/<token>?listo=1` (or `?error=1`);
 * - an RFC 8058 one-click POST from a mail provider (body `List-Unsubscribe=One-Click`) → 200 text "Listo.".
 * The token format is checked before any call; only failed lookups (bad format or mercadeo 404) count against the
 * client IP, and an IP over the limit gets 429 with the `invalid` text without calling mercadeo. No GET handler:
 * a link scanner fetching the List-Unsubscribe URL never unsubscribes anyone (Next answers 405).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS: Readonly<Record<string, string>> = { "cache-control": "no-store", "x-robots-tag": "noindex" };

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" } });
}

/** 303 with a relative Location (RFC 9110): correct behind Caddy whatever Host the app sees. */
function seeOther(location: string): Response {
  return new Response(null, { status: 303, headers: { ...HEADERS, location } });
}

async function isOneClick(req: Request): Promise<boolean> {
  try {
    const raw = (await req.text()).slice(0, 2_000);
    return new URLSearchParams(raw).get("List-Unsubscribe") === "One-Click";
  } catch {
    return false;
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await ctx.params;
  const ip = clientIp(req.headers);
  const limiter = failedLookups();
  const oneClick = await isOneClick(req);

  if (limiter.isBlocked(ip)) return text(429, t("preferencias.invalid"));
  if (!isPreferenceToken(token)) {
    limiter.recordFailure(ip);
    return text(404, t("preferencias.invalid"));
  }

  const result = await optOutPreference(token);
  if (result.kind === "not_found") {
    limiter.recordFailure(ip);
    return text(404, t("preferencias.invalid"));
  }

  if (result.kind === "error") return oneClick ? text(503, t("preferencias.error")) : seeOther(`/preferencias/${token}?error=1`);
  return oneClick ? text(200, "Listo.") : seeOther(`/preferencias/${token}?listo=1`);
}
