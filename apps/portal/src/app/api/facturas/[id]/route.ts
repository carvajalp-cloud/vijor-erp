import { NextResponse } from "next/server";

import { facturacion, ID_RE, PAY_GATEWAYS, type PayGateway, SESSION_RE, TOKEN_RE } from "@/documentos/lib/facturacion";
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
  return ID_RE.test(id) && TOKEN_RE.test(token) ? { id, token, action: url.searchParams.get("accion"), nc: url.searchParams.get("nc") } : null;
}

function pdfResponse(pdf: { bytes: ArrayBuffer; filename: string }) {
  return new NextResponse(pdf.bytes, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${pdf.filename}"`, ...NO_STORE } });
}

/** GET — the customer view (JSON) · `?accion=pdf` the invoice PDF · `?accion=pdf_nc&nc=<id>` a credit note's PDF (invoice token). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p) return notFound();
  if (p.action === "pdf") {
    const pdf = await facturacion.invoicePdf(p.id, p.token);
    return pdf.ok ? pdfResponse(pdf) : NextResponse.json({ status: pdf.status, detail: "not found" }, { status: pdf.status, headers: NO_STORE });
  }
  if (p.action === "pdf_nc") {
    if (!p.nc || !ID_RE.test(p.nc)) return notFound();
    const pdf = await facturacion.creditNotePdf(p.nc, p.token);
    return pdf.ok ? pdfResponse(pdf) : NextResponse.json({ status: pdf.status, detail: "not found" }, { status: pdf.status, headers: NO_STORE });
  }
  if (p.action) return notFound();
  const result = await facturacion.invoicePublic(p.id, p.token);
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message }, { status: result.status, headers: NO_STORE });
  return NextResponse.json(result.data, { headers: NO_STORE });
}

/**
 * POST `?accion=pagar {gateway: "yappy" | "tarjeta"}` — pay now: a provider page (real) or a test session (simulated).
 * POST `?accion=simular {sessionId, outcome}` — dev/test only: completes the test session through facturacion's
 * simulator after the invoice token was checked; a 403 from facturacion (not dev/test, or real gateway) becomes 404.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p || (p.action !== "pagar" && p.action !== "simular")) return notFound();
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ status: 400, detail: "invalid json" }, { status: 400 });
  const b = body as Record<string, unknown>;

  if (p.action === "pagar") {
    const gateway = b["gateway"];
    if (typeof gateway !== "string" || !(PAY_GATEWAYS as readonly string[]).includes(gateway)) {
      return NextResponse.json({ status: 400, detail: "pasarela_no_disponible", errors: [] }, { status: 400 });
    }
    const result = await facturacion.payInvoice(p.id, p.token, gateway as PayGateway, clientCtx(req));
    if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message, errors: result.errors ?? [] }, { status: result.status, headers: NO_STORE });
    return NextResponse.json(result.data, { status: 200, headers: NO_STORE });
  }

  const sessionId = b["sessionId"];
  const outcome = b["outcome"];
  if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId) || (outcome !== "aprobado" && outcome !== "rechazado")) {
    return NextResponse.json({ status: 400, detail: "invalid body" }, { status: 400 });
  }
  const view = await facturacion.invoicePublic(p.id, p.token);
  if (!view.ok) return view.status === 404 ? notFound() : NextResponse.json({ status: view.status, detail: view.message }, { status: view.status });
  const done = await facturacion.completeSimulated(sessionId, { outcome });
  if (!done.ok) {
    if (done.status === 403) return notFound();
    return NextResponse.json({ status: done.status, detail: done.message, errors: done.errors ?? [] }, { status: done.status, headers: NO_STORE });
  }
  return NextResponse.json({ outcome }, { status: 200, headers: NO_STORE });
}
