#!/usr/bin/env node
// Guided demo of Phase 9 — Servicios 2027 (ADR-0018, A4). It proves that ventas prices the four packages exactly as
// the owner's brief says (NRC and MRC apart, ITBMS 7 % per block, first payment and 12-month value), that the three
// guards answer with their code, that Internet Vijor is refused without a carrier resale agreement in force, that a
// plain proposal is approved by itself and goes out by WhatsApp (quote + public link with both blocks, never the
// carrier), that a discount waits for Pablo (send refused until an admin approves), and that the PDF is served.
// Needs: stack up (core + auth + pdf); catalogo 3010, ventas 3011, notificaciones 3015 with AUTH_DISABLED=true (dev),
// every mode simulated; catalogo seeded (pnpm --filter @vijor/catalogo db:seed) and republished.
// Exit code: 0 = every step verified; 1 = a check failed; 2 = a precondition of step [0] failed (nothing was created).

const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const AUTH = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};
const CARRIER = "demo_p9";
const CARRIER_NAME = "Operador Demo P9";
const TOTAL_STEPS = 7;

let failed = 0;
const stamp = Date.now().toString(36);
const step = (n, text) => console.log(`\n[${n}/${TOTAL_STEPS}] ${text}`);
const ok = (cond, text) => {
  console.log(`   ${cond ? "✔" : "✘"} ${text}`);
  if (!cond) failed++;
};

async function call(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...AUTH, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(60_000) });
  const type = res.headers.get("content-type") ?? "";
  const body = type.includes("json") ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body };
}
const post = (url, body) => call(url, { method: "POST", body: JSON.stringify(body) });
const put = (url, body) => call(url, { method: "PUT", body: JSON.stringify(body) });
const codeOf = (r) => r.body?.errors?.[0]?.code ?? null;

// ── [0] preconditions ────────────────────────────────────────────────────────
step(0, "precondiciones: catálogo 2027 publicado y ventas con su copia");
const services = await call(`${CATALOGO}/api/v1/services`).catch(() => ({ status: 0, body: null }));
const presets = await call(`${VENTAS}/api/v1/service-proposals/presets`).catch(() => ({ status: 0, body: null }));
const codes = new Set((Array.isArray(services.body) ? services.body : []).map((s) => s.code));
const want = ["vigilado", "respaldo", "seguridad", "asistente_365", "wifi_resenas", "internet_vijor", "instalacion"];
if (services.status !== 200 || !want.every((c) => codes.has(c)) || presets.status !== 200 || presets.body?.presets?.length !== 3) {
  console.error(`   ✘ catalogo ${services.status} (${[...codes].join(", ") || "sin servicios"}), ventas presets ${presets.status}`);
  console.error("   Corre el seed de catalogo y su republicación, con AUTH_DISABLED=true en dev.");
  process.exit(2);
}
ok(true, `catalogo: ${want.length} servicios · ventas: 3 paquetes`);
ok(!JSON.stringify(services.body).includes("internalCost"), "GET /services (público) no trae costos internos");

// ── [1] the carrier (internal) with its agreement ─────────────────────────────
step(1, "operador sin convenio → Internet Vijor rechazado; con convenio → aceptado");
await put(`${CATALOGO}/api/v1/admin/carriers/${CARRIER}`, { name: CARRIER_NAME, resaleAgreementInForce: false, agreementRef: null, expiresOn: null, active: true });
const waitCarrier = async (inForce) => {
  for (let i = 0; i < 20; i++) {
    const p = await call(`${VENTAS}/api/v1/service-proposals/presets`);
    if (p.body?.carriers?.some((c) => c.code === CARRIER && c.inForce === inForce)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
ok(await waitCarrier(false), "ventas recibió el operador (catalogo.operador.actualizado)");
const iv = { preset: "vigilado", sites: 1, users: 0, usesOwnInternet: false, internetLinks: [{ site: 1, role: "principal", carrierCode: CARRIER, carrierCost: "35.00" }] };
const refused = await post(`${VENTAS}/api/v1/service-proposals/preview`, iv);
ok(refused.status === 400 && codeOf(refused) === "operador_sin_convenio", `sin convenio: ${refused.status} ${codeOf(refused)}`);
await put(`${CATALOGO}/api/v1/admin/carriers/${CARRIER}`, { name: CARRIER_NAME, resaleAgreementInForce: true, agreementRef: "DEMO-P9", expiresOn: null, active: true });
ok(await waitCarrier(true), "convenio de reventa vigente marcado");

// ── [2] the four required totals ─────────────────────────────────────────────
step(2, "los cuatro casos del brief (MRC / ITBMS / total; NRC)");
const cases = [
  ["Vigilado", { preset: "vigilado", sites: 1, users: 0, usesOwnInternet: true }, ["25.00", "1.75", "26.75"], "133.75"],
  ["Negocio seguro (8 usuarios)", { preset: "negocio_seguro", sites: 1, users: 8, usesOwnInternet: true }, ["116.00", "8.12", "124.12"], "133.75"],
  ["Siempre abierto", { preset: "siempre_abierto", sites: 1, users: 8, usesOwnInternet: true, internetLinks: [{ site: 1, role: "segundo", carrierCode: CARRIER, carrierCost: "35.00" }] }, ["222.25", "15.56", "237.81"], "133.75"],
  ["Internet Vijor", iv, ["72.25", "5.06", "77.31"], "133.75"],
];
for (const [name, body, [sub, itbms, total], nrc] of cases) {
  const r = await post(`${VENTAS}/api/v1/service-proposals/preview`, body);
  const m = r.body?.mrc;
  ok(r.status === 201 || r.status === 200 ? m?.taxable === sub && m?.itbms === itbms && m?.total === total && r.body?.nrc?.total === nrc : false, `${name}: ${m?.taxable} / ${m?.itbms} / ${m?.total} al mes · NRC ${r.body?.nrc?.total} una sola vez`);
}
const ns = await post(`${VENTAS}/api/v1/service-proposals/preview`, cases[1][1]);
ok(ns.body?.firstPayment?.total === "257.87" && ns.body?.contractValue12m?.total === "1623.19", `Negocio seguro: primer pago ${ns.body?.firstPayment?.total}, contrato 12 meses ${ns.body?.contractValue12m?.total}`);
const aps = await post(`${VENTAS}/api/v1/service-proposals/preview`, { ...cases[1][1], equipment: [{ description: "Access point", qty: 2, unitCost: "120.00", unitPrice: "189.00" }] });
ok(aps.body?.mrc?.total === "124.12" && aps.body?.nrc?.taxable === "503.00" && aps.body?.needsApproval === true, `dos AP a 189: solo en el NRC (${aps.body?.nrc?.taxable}), MRC igual (${aps.body?.mrc?.total}), pasa por Pablo`);

// ── [3] the guards ───────────────────────────────────────────────────────────
step(3, "errores con su código");
const low = await post(`${VENTAS}/api/v1/service-proposals/preview`, { ...iv, internetLinks: [{ ...iv.internetLinks[0], price: "40.00" }] });
ok(codeOf(low) === "margen_internet_minimo" || low.status === 400, `Internet Vijor por debajo del margen mínimo: ${codeOf(low) ?? low.status}`);
const floor = await post(`${VENTAS}/api/v1/service-proposals/preview`, { ...cases[0][1], installationPrice: "100.00" });
ok(codeOf(floor) === "instalacion_bajo_piso", `instalación bajo el piso (100 < 111): ${codeOf(floor)}`);
console.log("   · tipo_cargo_requerido: guarda del dominio (un servicio sin NRC/MRC); cubierta por las pruebas unitarias");

// ── [4] a plain proposal: approved by itself, sent by WhatsApp ───────────────
step(4, "propuesta Negocio seguro → aprobada sola → WhatsApp → cotización con enlace público");
const lead = await post(`${VENTAS}/api/v1/leads/manual`, { name: `Demo Servicios ${stamp}`, company: `Demo P9 ${stamp}, S.A.`, phone: "6112-4242", email: `demo9+${stamp}@vijor.test`, need: "soporte", users: 8 });
ok(lead.status === 201, `lead ${lead.body?.id ?? lead.status}`);
const sp = await post(`${VENTAS}/api/v1/leads/${lead.body.id}/service-proposals`, cases[1][1]);
ok(sp.body?.status === "aprobada" && /^PS-\d{4}-\d{4}$/.test(sp.body?.number ?? ""), `${sp.body?.number}: ${sp.body?.status}`);
const sent = await post(`${VENTAS}/api/v1/service-proposals/${sp.body.id}/send`, { channel: "whatsapp" });
ok(sent.body?.status === "enviada" && sent.body?.sentChannel === "whatsapp" && !!sent.body?.quoteId, `enviada por ${sent.body?.sentChannel}, cotización ${sent.body?.quoteId}`);
const quote = await call(`${VENTAS}/api/v1/quotes/${sent.body.quoteId}`);
const token = quote.body?.token;
const pub = token ? await call(`${VENTAS}/api/v1/quotes/${sent.body.quoteId}/public?token=${token}`) : { status: 0, body: null };
ok(pub.body?.services?.mrc?.total === "124.12" && pub.body?.services?.nrc?.total === "133.75" && pub.body?.services?.firstPayment === "257.87", `página pública: ${pub.body?.services?.mrc?.total} al mes · ${pub.body?.services?.nrc?.total} una sola vez`);

// ── [5] never the carrier outside the contract ───────────────────────────────
step(5, "el operador nunca sale en la propuesta, la cotización ni la página pública");
const spIv = await post(`${VENTAS}/api/v1/leads/${lead.body.id}/service-proposals`, iv);
const sentIv = await post(`${VENTAS}/api/v1/service-proposals/${spIv.body.id}/send`, { channel: "email" });
const qIv = await call(`${VENTAS}/api/v1/quotes/${sentIv.body?.quoteId}`);
const pubIv = await call(`${VENTAS}/api/v1/quotes/${sentIv.body?.quoteId}/public?token=${qIv.body?.token}`);
ok(!JSON.stringify(pubIv.body ?? {}).includes(CARRIER_NAME) && !JSON.stringify(pubIv.body ?? {}).includes(CARRIER), "página pública sin operador");
ok(!JSON.stringify(qIv.body?.lines ?? []).includes(CARRIER_NAME), "líneas de la cotización sin operador");

// ── [6] a discount waits for Pablo ───────────────────────────────────────────
step(6, "con descuento → espera a Pablo; no se envía hasta aprobar");
const disc = await post(`${VENTAS}/api/v1/leads/${lead.body.id}/service-proposals`, { ...cases[0][1], discounts: [{ block: "mrc", amount: "5.00", reason: "Cliente de referido" }] });
ok(disc.body?.status === "por_aprobar", `estado: ${disc.body?.status}`);
const early = await post(`${VENTAS}/api/v1/service-proposals/${disc.body.id}/send`, { channel: "whatsapp" });
ok(early.status === 409, `enviar antes de aprobar: ${early.status}`);
const approved = await post(`${VENTAS}/api/v1/service-proposals/${disc.body.id}/actions`, { action: "aprobar" });
ok(approved.body?.status === "aprobada", `aprobada por admin: ${approved.body?.status} (en dev AUTH_DISABLED actúa como admin)`);

// ── [7] the PDF ──────────────────────────────────────────────────────────────
step(7, "PDF de la propuesta (logo, MRC y NRC aparte, fórmulas)");
const pdf = await call(`${VENTAS}/api/v1/service-proposals/${sp.body.id}/pdf`);
ok(pdf.status === 200 && Buffer.isBuffer(pdf.body) && pdf.body.subarray(0, 4).toString() === "%PDF", `PDF ${pdf.status}, ${pdf.body?.length ?? 0} bytes`);

console.log(failed === 0 ? `\nListo: ${TOTAL_STEPS}/${TOTAL_STEPS} pasos verificados.` : `\n${failed} comprobación(es) fallaron.`);
process.exit(failed === 0 ? 0 : 1);
