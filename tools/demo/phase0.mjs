#!/usr/bin/env node
// Guided demo of Phase 0 (brief §8.4). Assumes `pnpm stack:up` is green and `catalogo` is running
// (pnpm --filter @vijor/catalogo dev) on CATALOGO_URL. Shows: seed → public read → admin write →
// the event leaving through the outbox and arriving on the module's JetStream stream.
import { JSONCodec, connect } from "nats";

const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);

step(1, `catálogo público — GET ${CATALOGO}/api/v1/plans`);
const plans = await (await fetch(`${CATALOGO}/api/v1/plans`)).json();
for (const p of plans) console.log(`   ${p.code.padEnd(10)} ${p.type.padEnd(8)} $${p.price}/mes  hasta ${p.maxUsers} usuarios${p.recommended ? "  ← recomendado" : ""}`);

step(2, "flags de contenido — la regla de oro: una promesa se muestra solo si implemented = true");
const flags = await (await fetch(`${CATALOGO}/api/v1/flags`)).json();
console.log(`   ${flags.length} promesas registradas, ${flags.filter((f) => f.implemented).length} implementadas`);

step(3, "suscribirse al stream VIJOR_CATALOGO (consumidor efímero) y escuchar catalogo.plan.actualizado.v1");
const nc = await connect({ servers: NATS_URL, name: "demo-phase0" });
const js = nc.jetstream();
const jsm = await nc.jetstreamManager();
const durable = `demo-${Date.now().toString(36)}`;
await jsm.consumers.add("VIJOR_CATALOGO", { durable_name: durable, ack_policy: "explicit", deliver_policy: "new", filter_subject: "catalogo.plan.actualizado.v1" });
const consumer = await js.consumers.get("VIJOR_CATALOGO", durable);
const codec = JSONCodec();

step(4, "escritura admin — PUT /api/v1/plans/negocio (mismo precio: no abre versión nueva; emite el evento igual)");
// A1 (trap T1): read the current plan first and PUT its own values back, so the demo never opens a price version.
const current = await (await fetch(`${CATALOGO}/api/v1/plans/negocio`)).json();
const res = await fetch(`${CATALOGO}/api/v1/plans/negocio`, {
  method: "PUT",
  headers: { "content-type": "application/json", ...(process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {}) },
  body: JSON.stringify({ type: current.type, name: current.name, price: current.price, maxUsers: current.maxUsers, visitsIncluded: current.visitsIncluded, recommended: current.recommended, active: current.active }),
});
console.log(`   precio actual de Negocio: $${current.price}/mes (se envía el mismo)`);
console.log(`   HTTP ${res.status} ${res.status === 401 ? "(sin TOKEN y AUTH_DISABLED=false: esperado en un entorno con Keycloak; exporta TOKEN=...)" : ""}`);

step(5, "esperando el evento en JetStream (relay del outbox, ≤ 5 s)…");
const msgs = await consumer.fetch({ max_messages: 1, expires: 5000 });
let got = false;
for await (const m of msgs) {
  const ev = codec.decode(m.data);
  console.log(`   ✓ ${ev.type} v${ev.version} id=${ev.id} correlation=${ev.correlationId}`);
  console.log(`     payload: ${ev.payload.planCode} $${ev.payload.price.amount} ${ev.payload.price.currency} efectivo ${ev.payload.effectiveFrom}`);
  m.ack();
  got = true;
}
if (!got) console.log("   (no llegó ningún evento: ¿el PUT devolvió 401? con AUTH_DISABLED=true en catálogo el demo es completo)");
await jsm.consumers.delete("VIJOR_CATALOGO", durable);
await nc.drain();

step(6, "dónde mirar: OpenAPI en /api/v1/docs · outbox/inbox/audit_log en vijor_catalogo · trazas en Grafana (perfil obs)");
console.log("\nFase 0: cimientos listos.\n");
