#!/usr/bin/env node
// Guided demo of Phase 1 (brief §8.4). Needs: stack up, catalogo (3010), ventas (3011), mesa (3013), web (3100).
// Shows: the site reads the catalogue → a visitor books the free visit → mesa confirms through events →
// the lead appears in ventas → a content flag toggled in catalogo makes a promise appear on the site.
const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const MESA = process.env.MESA_URL ?? "http://localhost:3013";
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const auth = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const json = async (url, init) => {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });

step(1, `el sitio lee el catálogo — GET ${WEB}/soporte-ti`);
const html = await (await fetch(`${WEB}/soporte-ti`)).text();
// A1: the expected prices come from the catalogue (never hand-written), formatted like the site ("$375" for whole amounts).
const money = (amount) => {
  const n = Number(amount);
  return Number.isInteger(n) ? `$${n.toLocaleString("en-US")}` : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const prices = (await (await fetch(`${CATALOGO}/api/v1/plans`)).json()).filter((p) => p.type === "soporte").map((p) => money(p.price));
console.log(`   precios del catálogo: ${prices.join(" ")}`);
console.log(`   planes con precio en la página: ${prices.filter((p) => html.includes(p)).join(" ") || "—"}`);
console.log(`   bloque "visita sin costo" visible: ${html.includes('data-testid="booking-cta"') ? "sí" : "no (flag visita_gratis_2h apagado)"}`);

step(2, "cupos reales de mesa, publicados por evento y servidos por ventas — GET /api/v1/visit-requests/availability");
const avail = await json(`${VENTAS}/api/v1/visit-requests/availability`);
const slots = avail.body?.slots ?? [];
console.log(`   ${slots.length} horarios libres (${avail.body?.timezone}); primero: ${slots[0] ? fmt.format(new Date(slots[0].startAt)) : "—"}`);
if (slots.length === 0) {
  console.log("   (mesa aún no publicó cupos: arranca services/mesa y espera 5 s)");
  process.exit(1);
}

step(3, "un visitante agenda la visita sin costo en el último horario libre — POST /api/v1/visit-requests");
const chosen = slots[slots.length - 1].startAt;
const booking = await json(`${VENTAS}/api/v1/visit-requests`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  // turnstileToken: any value passes with Cloudflare's test secret (dev); the site sends the real widget token
  body: JSON.stringify({ name: "Demo Fase 1", company: "Empresa Demo", phone: "6112-4242", address: "Calle 50, San Francisco", startAt: chosen, need: "combo", consent: true, attribution: { source: "demo" }, turnstileToken: process.env.TURNSTILE_TOKEN ?? "demo" }),
});
console.log(`   HTTP ${booking.status} → solicitud ${booking.body?.visitRequestId} (lead ${booking.body?.leadId})`);
if (booking.status !== 201) {
  console.log(`   ${booking.body?.detail ?? ""} ${JSON.stringify(booking.body?.errors ?? "")}`);
  process.exit(1);
}

step(4, "la saga: ventas.visita.solicitada → mesa reserva el cupo → mesa.visita.confirmada → ventas confirma");
let status = null;
for (let i = 0; i < 20; i++) {
  await sleep(500);
  status = (await json(`${VENTAS}/api/v1/visit-requests/${booking.body.visitRequestId}?token=${booking.body.token}`)).body;
  if (status?.status !== "solicitada") break;
}
console.log(`   estado: ${status?.status}${status?.technicianName ? ` · técnico ${status.technicianName}` : ""} · ${status?.startAt ? fmt.format(new Date(status.startAt)) : ""}`);

step(5, "mesa: la visita quedó en su agenda — GET /api/v1/visits");
const visits = await json(`${MESA}/api/v1/visits`, { headers: auth });
const mine = (visits.body ?? []).find((v) => v.visitRequestId === booking.body.visitRequestId);
console.log(`   ${mine ? `visita ${mine.id} (${mine.status}) en ${mine.address}` : visits.status === 401 ? "(mesa pide token: exporta TOKEN=… o AUTH_DISABLED=true en dev)" : "no encontrada"}`);

step(6, "ventas: el lead y su línea de tiempo — GET /api/v1/leads/:id");
const lead = await json(`${VENTAS}/api/v1/leads/${booking.body.leadId}`, { headers: auth });
console.log(`   ${lead.status === 200 ? `${lead.body.contactName} · ${lead.body.channel} · etapa ${lead.body.stage} · eventos: ${lead.body.events.map((e) => e.kind).join(" → ")}` : "(ventas pide token)"}`);

step(7, "el visitante cancela con su enlace — DELETE /api/v1/visit-requests/:id?token= → mesa libera el cupo");
const cancel = await json(`${VENTAS}/api/v1/visit-requests/${booking.body.visitRequestId}?token=${booking.body.token}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" });
await sleep(1500);
const after = await json(`${VENTAS}/api/v1/visit-requests/availability`);
console.log(`   HTTP ${cancel.status} · el horario ${fmt.format(new Date(chosen))} vuelve a estar libre: ${(after.body?.slots ?? []).some((s) => s.startAt === chosen) ? "sí" : "todavía no (espera el siguiente snapshot)"}`);

step(8, "la regla de oro: encender un flag en catálogo hace aparecer la promesa en el sitio");
const flag = "combo_10";
// Phase 4 (§17 M12): the flag's state is read first and restored at the end, so this demo never undoes what
// demo:phase4 proved (combo_10 may be ON in dev since Phase 4).
const flagsBefore = await json(`${CATALOGO}/api/v1/flags`);
const previous = (Array.isArray(flagsBefore.body) ? flagsBefore.body : []).find((f) => f.key === flag)?.implemented === true;
const before = (await (await fetch(`${WEB}/`)).text()).includes('data-testid="promise-combo_10"');
const on = await json(`${CATALOGO}/api/v1/flags/${flag}`, { method: "PUT", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify({ implemented: true }) });
console.log(`   PUT /flags/${flag} → HTTP ${on.status}; el sitio revalida cada ${process.env.REVALIDATE_SECONDS ?? 300} s (ISR); antes: ${before ? "visible" : "oculto"}`);
const restored = await json(`${CATALOGO}/api/v1/flags/${flag}`, { method: "PUT", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify({ implemented: previous }) });
console.log(`   (flag devuelto a su estado anterior: ${previous ? "ON" : "OFF"} · HTTP ${restored.status})`);

console.log("\nFase 1: sitio + catálogo + leads + agenda real, de punta a punta.\n");
