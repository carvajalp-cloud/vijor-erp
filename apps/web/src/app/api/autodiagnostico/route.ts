import { NextResponse } from "next/server";

import { DIAG_MAX_BODY, diagEnv, relayDiagnostic } from "@/lib/diag-relay";
import { relayEnv, verifyTurnstile, visitorIp } from "@/lib/lead-relay";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * Phase O3 — the self-diagnosis is sent here: Turnstile (`TURNSTILE_SECRET`), then signed with `DIAG_HMAC_SECRET` and
 * relayed to `DIAG_ENDPOINT`. If the ERP does not answer, the page offers WhatsApp (503 `fallback: "whatsapp"`).
 */
export async function POST(req: Request) {
  const size = Number(req.headers.get("content-length") ?? "0");
  if (size > DIAG_MAX_BODY) return NextResponse.json({ status: 413, detail: "muy_grande", errors: [{ path: "bill", message: "la foto pesa demasiado" }] }, { status: 413, headers: NO_STORE });
  const text = await req.text().catch(() => "");
  if (text.length > DIAG_MAX_BODY) return NextResponse.json({ status: 413, detail: "muy_grande", errors: [{ path: "bill", message: "la foto pesa demasiado" }] }, { status: 413, headers: NO_STORE });
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ status: 400, detail: "invalid json", errors: [] }, { status: 400, headers: NO_STORE });
  const input = body as Record<string, unknown>;
  const contact = input["contact"] as Record<string, unknown> | undefined;
  if (contact && typeof contact["website"] === "string" && contact["website"].trim() !== "") return NextResponse.json({ outcome: "completo" }, { status: 201, headers: NO_STORE });

  const ip = visitorIp(req.headers);
  const captcha = await verifyTurnstile(input["turnstileToken"], ip, relayEnv());
  if (!captcha.ok) {
    if (captcha.reason === "no_configurado" || captcha.reason === "error") return NextResponse.json({ status: 503, detail: "erp_no_disponible", fallback: "whatsapp" }, { status: 503, headers: NO_STORE });
    return NextResponse.json({ status: 400, detail: "captcha", errors: [{ path: "turnstileToken", message: "verificación fallida" }] }, { status: 400, headers: NO_STORE });
  }
  const out = await relayDiagnostic(input, { ip, userAgent: req.headers.get("user-agent") ?? undefined }, captcha.hostname, diagEnv());
  return NextResponse.json(out.body, { status: out.status, headers: NO_STORE });
}