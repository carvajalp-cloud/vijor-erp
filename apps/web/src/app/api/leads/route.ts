import { NextResponse } from "next/server";

import { relayEnv, relayLead, verifyTurnstile, visitorIp } from "@/lib/lead-relay";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * Phase 13 — Browser → this Worker → ERP. Turnstile is checked here (secret `TURNSTILE_SECRET`); the lead is then
 * signed (`LEADS_HMAC_SECRET`) and sent to `LEADS_ENDPOINT`. ventas validates the fields, deduplicates by delivery
 * and stores the lead. If the ERP does not answer, the form shows WhatsApp (503 `fallback: "whatsapp"`).
 * The honeypot is answered like a success and nothing is sent (as ventas does).
 */
export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ status: 400, detail: "invalid json", errors: [] }, { status: 400, headers: NO_STORE });
  const lead = body as Record<string, unknown>;
  if (typeof lead["website"] === "string" && lead["website"].trim() !== "") return NextResponse.json({ id: crypto.randomUUID() }, { status: 201, headers: NO_STORE });

  const env = relayEnv();
  const ip = visitorIp(req.headers);
  const captcha = await verifyTurnstile(lead["turnstileToken"], ip, env);
  if (!captcha.ok) {
    if (captcha.reason === "no_configurado" || captcha.reason === "error") {
      // our side is broken, not the visitor: offer WhatsApp instead of asking to retry the captcha
      return NextResponse.json({ status: 503, detail: "erp_no_disponible", fallback: "whatsapp" }, { status: 503, headers: NO_STORE });
    }
    return NextResponse.json({ status: 400, detail: "captcha", errors: [{ path: "turnstileToken", message: "verificación fallida" }] }, { status: 400, headers: NO_STORE });
  }

  const out = await relayLead(lead, { ip, userAgent: req.headers.get("user-agent") ?? undefined }, captcha.hostname, env);
  return NextResponse.json(out.body, { status: out.status, headers: NO_STORE });
}
