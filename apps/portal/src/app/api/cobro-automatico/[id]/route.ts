import { NextResponse } from "next/server";

import { facturacion, ID_RE, SESSION_RE, SETUP_GATEWAYS, SIM_BEHAVIOURS, type SetupGateway, type SimBehaviour, TOKEN_RE } from "@/documentos/lib/facturacion";
import { clientCtx } from "@/documentos/lib/ventas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

function notFound() {
  return NextResponse.json({ status: 404, detail: "not found" }, { status: 404, headers: NO_STORE });
}

function params(req: Request, id: string) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  return ID_RE.test(id) && TOKEN_RE.test(token) ? { id, token, action: url.searchParams.get("accion") } : null;
}

/** GET — the payment-method link (company, status, automatic gateways, authorization text). 410 when it expired. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p || p.action) return notFound();
  const result = await facturacion.setupPublic(p.id, p.token);
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message }, { status: result.status, headers: NO_STORE });
  return NextResponse.json(result.data, { headers: NO_STORE });
}

/**
 * POST `?accion=iniciar {gateway: "tarjeta" | "ach", consent: true}` — the authorization is accepted and the provider
 * session starts; the visitor's IP and user agent go to facturacion as the consent evidence (`clientCtx`). Never Yappy.
 * POST `?accion=simular {sessionId, outcome, behaviour}` — dev/test only (403 from facturacion → 404).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p || (p.action !== "iniciar" && p.action !== "simular")) return notFound();
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ status: 400, detail: "invalid json" }, { status: 400 });
  const b = body as Record<string, unknown>;

  if (p.action === "iniciar") {
    const gateway = b["gateway"];
    if (b["consent"] !== true) return NextResponse.json({ status: 400, detail: "consentimiento_requerido", errors: [{ path: "consent", code: "consentimiento_requerido", message: "" }] }, { status: 400 });
    if (typeof gateway !== "string" || !(SETUP_GATEWAYS as readonly string[]).includes(gateway)) {
      return NextResponse.json({ status: 400, detail: "pasarela_no_disponible", errors: [] }, { status: 400 });
    }
    const result = await facturacion.startSetup(p.id, p.token, gateway as SetupGateway, clientCtx(req));
    if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message, errors: result.errors ?? [] }, { status: result.status, headers: NO_STORE });
    return NextResponse.json(result.data, { status: 200, headers: NO_STORE });
  }

  const sessionId = b["sessionId"];
  const outcome = b["outcome"];
  const behaviour = b["behaviour"];
  if (
    typeof sessionId !== "string" ||
    !SESSION_RE.test(sessionId) ||
    (outcome !== "aprobado" && outcome !== "rechazado") ||
    (behaviour !== undefined && (typeof behaviour !== "string" || !(SIM_BEHAVIOURS as readonly string[]).includes(behaviour)))
  ) {
    return NextResponse.json({ status: 400, detail: "invalid body" }, { status: 400 });
  }
  const view = await facturacion.setupPublic(p.id, p.token);
  if (!view.ok) return view.status === 404 ? notFound() : NextResponse.json({ status: view.status, detail: view.message }, { status: view.status });
  const done = await facturacion.completeSimulated(sessionId, { outcome, ...(behaviour ? { behaviour: behaviour as SimBehaviour } : {}) });
  if (!done.ok) {
    if (done.status === 403) return notFound();
    return NextResponse.json({ status: done.status, detail: done.message, errors: done.errors ?? [] }, { status: done.status, headers: NO_STORE });
  }
  return NextResponse.json({ outcome }, { status: 200, headers: NO_STORE });
}
