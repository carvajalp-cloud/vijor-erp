#!/usr/bin/env node
// Guided demo of Phase 2 (brief §8.4). Needs: stack up, catalogo (3010), ventas (3011), clientes (3012),
// mesa (3013), notificaciones (3015). Dev mode (AUTH_DISABLED=true in the services).
// Shows: lead → quote → public acceptance (legal data) → contract sent → OTP by WhatsApp (simulated)
// → signature → clientes onboards the account + Keycloak user → welcome message → promotion counter → lead ganado.
const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const CLIENTES = process.env.CLIENTES_URL ?? "http://localhost:3012";
const NOTIF = process.env.NOTIFICACIONES_URL ?? "http://localhost:3015";
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = async (url, init = {}) => {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${url} → ${res.status} ${JSON.stringify(body)}`);
  return body;
};
const waitFor = async (fn, tries = 30) => {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(1000);
  }
  return undefined;
};
const stamp = Date.now().toString(36);

step(1, "lead manual desde el ERP — POST /api/v1/leads/manual (ventas)");
const lead = await json(`${VENTAS}/api/v1/leads/manual`, { method: "POST", body: JSON.stringify({ name: `Demo Fase 2 ${stamp}`, company: `Demo Dos ${stamp}, S.A.`, phone: "6112-4242", email: `demo2+${stamp}@vijor.test`, need: "combo", users: 18 }) });
console.log(`   lead ${lead.id}`);

step(2, "cotización: Negocio con 18 usuarios + Conecta en 1 sede (combo −10 %, instalación por promoción) — POST /leads/:id/quotes + /send");
const quote = await json(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, { method: "POST", body: JSON.stringify({ supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"] }) });
const sent = await json(`${VENTAS}/api/v1/quotes/${quote.id}/send`, { method: "POST" });
console.log(`   ${sent.number}: mensualidad $${sent.monthlyTotal} (ITBMS incluido) · primer pago $${sent.total} · PDF ${sent.pdfKey}`);
const msg1 = await waitFor(async () => (await json(`${NOTIF}/api/v1/messages?limit=10`)).find((m) => m.templateCode === "cotizacion_enviada" && m.body.includes(sent.number)));
console.log(`   WhatsApp (simulado) al lead: "${(msg1?.body ?? "…").split("\n")[0].slice(0, 90)}…" → ${msg1?.status ?? "pendiente"}`);

step(3, "el cliente acepta en el sitio y deja los datos legales — POST /quotes/:id/public/accept?token= → contrato automático");
const accepted = await json(`${VENTAS}/api/v1/quotes/${quote.id}/public/accept?token=${sent.token}`, {
  method: "POST",
  body: JSON.stringify({ company: `Demo Dos ${stamp}, S.A.`, ruc: `155${stamp.slice(0, 6).padEnd(6, "0")}-1-2020`, dv: "45", legalRepresentative: "Ana Pérez", billingEmail: `demo2+${stamp}@vijor.test`, whatsapp: "6112-4242", sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }], consent: true, turnstileToken: "demo" }),
});
const contract = await json(`${VENTAS}/api/v1/contracts/${accepted.contractId}`);
console.log(`   contrato ${contract.number} (${contract.status}) · enlace de firma ${process.env.PUBLIC_SITE_URL ?? "http://localhost:3100"}/firma/${contract.id}?token=…`);

step(4, "código de firma por WhatsApp — POST /contracts/:id/public/otp?token= → ventas.firma.otp_generado → notificaciones");
await json(`${VENTAS}/api/v1/contracts/${contract.id}/public/otp?token=${accepted.contractToken}`, { method: "POST", body: JSON.stringify({ channel: "whatsapp" }) });
const otpMsg = await waitFor(async () => (await json(`${NOTIF}/api/v1/messages?limit=10`)).find((m) => m.templateCode === "firma_otp" && m.at > contract.sentAt));
const code = /\b(\d{6})\b/.exec(otpMsg?.body ?? "")?.[1];
console.log(`   mensaje: "${otpMsg?.body?.slice(0, 70) ?? "…"}" → código ${code}`);

step(5, "firma — POST /contracts/:id/public/sign?token= {code, firmante, documento, cargo, tres declaraciones}");
const signed = await json(`${VENTAS}/api/v1/contracts/${contract.id}/public/sign?token=${accepted.contractToken}`, {
  method: "POST",
  body: JSON.stringify({ code, signerName: "Ana Pérez", signerIdType: "cedula", signerIdNumber: "8-123-4567", signerRole: "Gerente general", accepted: true, authorityDeclared: true, remoteAccessAuthorized: true }),
});
console.log(`   ${signed.status} ${signed.signedAt} → ventas.contrato.firmado + ventas.promocion.consumida`);
const signedContract = await json(`${VENTAS}/api/v1/contracts/${contract.id}`);
const signedHash = signedContract.signatures?.at(-1)?.signedPdfSha256 ?? signedContract.signature?.signedPdfSha256 ?? "—";
const signedMsg = await waitFor(async () => (await json(`${NOTIF}/api/v1/messages?limit=30`)).find((m) => m.templateCode === "contrato_firmado" && m.body.includes(contract.number)), 20);
console.log(`   contrato firmado: SHA-256 ${signedHash} · enlace enviado por WhatsApp y correo (contrato_firmado)${signedMsg ? "" : " — mensaje aún pendiente"}`);

step(6, "clientes: alta automática de la cuenta (+ usuario del portal en Keycloak) — GET /api/v1/accounts");
const account = await waitFor(async () => (await json(`${CLIENTES}/api/v1/accounts`)).find((a) => a.company === `Demo Dos ${stamp}, S.A.`));
if (account) {
  const full = await json(`${CLIENTES}/api/v1/accounts/${account.id}`);
  console.log(`   cuenta ${full.id} · contratos: ${full.contracts.map((c) => `${c.kind} ${c.planName} (${c.status}, vence ${c.endAt.slice(0, 10)})`).join(" · ")}`);
  console.log(`   contactos: ${full.contacts.map((c) => `${c.name}${c.keycloakUserId ? " [usuario portal]" : ""}`).join(", ")}`);
} else console.log("   (la cuenta aún no aparece: ¿está corriendo services/clientes?)");

step(7, "notificaciones: bienvenida con todo lo que el cliente puede hacer — GET /api/v1/messages");
const welcome = await waitFor(async () => (await json(`${NOTIF}/api/v1/messages?limit=20`)).find((m) => m.templateCode === "bienvenida_cliente" && m.body.includes(`Demo Dos ${stamp}`)));
console.log(`   ${welcome ? `${welcome.channel} → ${welcome.toAddr}: "${welcome.body.split("\n")[0]}" (${welcome.status})` : "pendiente"}`);
const portal = (await json(`${NOTIF}/api/v1/messages?limit=20`)).find((m) => m.templateCode === "bienvenida_portal" && m.toAddr.includes(stamp));
console.log(`   acceso al portal: ${portal ? `${portal.channel} → ${portal.toAddr} (contraseña temporal incluida)` : "—"}`);

step(8, "catálogo: la promoción avanzó — GET /api/v1/promotions · ventas: lead ganado");
const promo = (await json(`${CATALOGO}/api/v1/promotions`)).find((p) => p.code === "instalacion_gratis");
console.log(`   instalacion_gratis: ${promo?.used}/${promo?.cap} usadas`);
const leadAfter = await waitFor(async () => {
  const l = await json(`${VENTAS}/api/v1/leads/${lead.id}`);
  return l.stage === "ganado" ? l : undefined;
});
console.log(`   lead: etapa ${leadAfter?.stage ?? "(aún no ganado)"} · línea de tiempo: ${(leadAfter ?? (await json(`${VENTAS}/api/v1/leads/${lead.id}`))).events.map((e) => e.kind).join(" → ")}`);

step(9, "WhatsApp entrante de un número desconocido → lead nuevo (dev simulador) — POST /dev/whatsapp/inbound");
const inbound = await json(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { method: "POST", body: JSON.stringify({ from: `+5076${stamp.replace(/\D/g, "").padEnd(7, "1").slice(0, 7)}`, text: "Hola, quiero internet para mi oficina", name: "Carlos" }) });
const waLead = await waitFor(async () => (await json(`${VENTAS}/api/v1/leads?limit=50`)).find((l) => l.source === "whatsapp" && l.phone?.endsWith(inbound.from.slice(-7))));
console.log(`   ${waLead ? `lead ${waLead.id} creado desde WhatsApp (${waLead.contactName})` : "pendiente"}`);

console.log("\nFase 2: pipeline, cotizador, contrato con firma, alta automática, bienvenida y WhatsApp bidireccional, de punta a punta.\n");
