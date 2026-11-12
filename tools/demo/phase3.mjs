#!/usr/bin/env node
// Guided demo of Phase 3 (brief §8.4, CONTRACT §12.1): help desk, technical notices and the on-site technician, end to
// end. Phase 8 (ADR-0016): the monitoring service was retired; steps 9–12 now prove the same single queue with the
// notices of Vijor NetOps, received through services/integraciones (its dev simulator /dev/netops/*, signed webhook).
// Needs: stack up (core + auth + pdf); catalogo 3010, ventas 3011, clientes 3012, mesa 3013, integraciones 3014 and
// notificaciones 3015 running with AUTH_DISABLED=true (dev); web 3100; catalogo and mesa seeds; seed-dev-users.sh.
// Every check is recorded against its step. A content flag is switched ON only when every step that proves it passed
// in this run (CONTRACT §11, decision 16); a Phase-3 flag left ON by an earlier run whose proof now fails is switched
// OFF (golden rule). Exit code: 0 = 14/14 steps verified and no new dead letters of the Phase-3 services;
// 1 = a check failed or VIJOR_DLQ grew; 2 = a precondition of step [0] failed (nothing was created).
// Step [0] also compares ventas' plan read model with catalogo and republishes the catalogue when they differ (ventas'
// Phase-2 integration test leaves Negocio with 2 visits there, runbook §5d). Step [13] ends the demo account: its
// contracts are cancelled inside the 30-day guarantee, so no automatic job (preventive visits) touches the account
// after the run and the simulated NetOps receives the account as cancelado (CONTRACT §12.1, last paragraph).
// Step [14] no longer proves internet_lo_resolvemos (its control is Vijor NetOps'): in dev it switches that flag OFF
// when it finds it ON (Phase 8 D12, the only flag write towards OFF) and checks that the NetOps-dependent flags are OFF.
import { randomUUID } from "node:crypto";

import { connect } from "nats";

const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const CLIENTES = process.env.CLIENTES_URL ?? "http://localhost:3012";
const MESA = process.env.MESA_URL ?? "http://localhost:3013";
const INTEGRACIONES = process.env.INTEGRACIONES_URL ?? "http://localhost:3014";
const NOTIF = process.env.NOTIFICACIONES_URL ?? "http://localhost:3015";
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
/** apps/web ISR interval: export the web's value; the page poll of step [14] ends as soon as the promises show. */
const REVALIDATE_SECONDS = Number(process.env.REVALIDATE_SECONDS ?? 300) || 300;
const AUTH = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};

// ── helpers: step, sleep, json, waitFor, stamp (as in phase2.mjs) + check, pa, msgs, outbox ─────────────────────
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const say = (msg) => console.log(`   ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36);

/** fetch with a 30-s timeout; never throws on an HTTP status (the caller decides). */
async function call(method, url, body) {
  const headers = { ...AUTH };
  const init = { method, headers, signal: AbortSignal.timeout(30_000) };
  if (method !== "GET" && method !== "DELETE") {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body ?? {});
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, ok: res.ok, headers: res.headers, body: data };
}
/** Machine code + Spanish detail of a problem+json body (C4), else a short preview. */
const detail = (b) => {
  if (b && typeof b === "object") {
    return (
      [b.errors?.[0]?.code, b.detail ?? b.message].filter(Boolean).join(" ") ||
      JSON.stringify(b).slice(0, 200)
    );
  }
  return String(b ?? "").slice(0, 200);
};
/** As in phase2.mjs: the parsed body, or an Error naming the call (query strings stripped: ventas links carry tokens). */
const json = async (url, init = {}) => {
  const method = init.method ?? "GET";
  const r = await call(method, url, init.body);
  if (!r.ok) throw new Error(`${method} ${url.replace(/\?.*$/, "")} → ${r.status} ${detail(r.body)}`);
  return r.body;
};
const get = (url) => json(url);
const post = (url, body) => json(url, { method: "POST", body });
/** ≤ 30 tries × 1 s; an error counts as "not yet" (a 404 before the consumer ran). A timeout returns undefined. */
const waitFor = async (fn, tries = 30) => {
  for (let i = 0; i < tries; i++) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      // not there yet
    }
    if (i < tries - 1) await sleep(1000);
  }
  return undefined;
};

const ran = new Set();
const failures = new Map();
/** Records a failed check against its step; the run exits 1 when any check failed. */
function check(cond, label, n) {
  if (!cond) {
    failures.set(n, [...(failures.get(n) ?? []), label]);
    console.log(`   \x1b[31m✗ ${label}\x1b[0m`);
  }
  return Boolean(cond);
}
const passed = (n) => ran.has(n) && !failures.has(n);
class Skip extends Error {}
/** A step needs what an earlier step produced: missing → the step is recorded as failed ("omitido"). */
const need = (value, what) => {
  if (!value) throw new Skip(what);
  return value;
};
async function runStep(n, title, fn) {
  step(n, title);
  ran.add(n);
  try {
    await fn();
  } catch (err) {
    check(
      false,
      err instanceof Skip
        ? `omitido: falta ${err.message}`
        : `error: ${err instanceof Error ? err.message : String(err)}`,
      n,
    );
  }
}
/** One call of a clean-up: a failure is recorded and the clean-up goes on. */
async function attempt(n, label, fn) {
  try {
    return await fn();
  } catch (err) {
    check(false, `${label}: ${err instanceof Error ? err.message : String(err)}`, n);
    return undefined;
  }
}

const fmt = new Intl.DateTimeFormat("es-PA", {
  timeZone: "America/Panama",
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "numeric",
  minute: "2-digit",
});
/** es-PA, America/Panama: weekday + date + time. */
const pa = (iso) => (iso ? fmt.format(new Date(iso)) : "—");
const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000; // UTC-5 all year, no DST
/** A Date whose UTC fields read the Panamá wall clock of `at`. */
const panamaClock = (at) => new Date(new Date(at).getTime() - PANAMA_OFFSET_MS);
const panamaDay = (at) => panamaClock(at).toISOString().slice(0, 10);
const periodOf = (at) => panamaDay(at).slice(0, 7);
const nextPeriod = (period) => {
  const [y, m] = period.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
const monthName = (period) =>
  new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${period}-15T12:00:00Z`),
  );
const PRIORITY_LABEL = { baja: "baja", media: "media", alta: "alta", critica: "crítica" };
const prio = (p) => PRIORITY_LABEL[p] ?? p ?? "?";
const CHANNEL_LABEL = { whatsapp: "WhatsApp", email: "correo" };
const firstLine = (s) => {
  const line = String(s ?? "").split("\n")[0];
  return line.length > 130 ? `${line.slice(0, 130)}…` : line;
};
const short = (s) => (!s ? "—" : s.length > 18 ? `${s.slice(0, 18)}…` : s);
/** "1 visita" / "2 visitas" ("?" when unknown). */
const visitas = (n) => (Number.isInteger(n) ? `${n} ${n === 1 ? "visita" : "visitas"}` : "? visitas");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TK = /^TK-\d{4}-\d{4,}$/;
/** Key-order-independent JSON: Postgres jsonb does not keep key order, so a replayed body may list keys differently. */
const canon = (v) =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );

/** notificaciones message log, newest first (GET /api/v1/messages?…). */
const msgs = (query) => get(`${NOTIF}/api/v1/messages?${query}`);
/** Recent outbox rows of one subject (GET <svc>/api/v1/dev/outbox, admin + dev only, N23). */
const outbox = (base, subject) =>
  get(`${base}/api/v1/dev/outbox?subject=${encodeURIComponent(subject)}&limit=100`);
/** Phase-3 customer and internal ticket templates: each must carry a UUID correlation.ticketId (REQ-21). */
const OTHER_TICKET_TEMPLATES = new Set([
  "sla_incumplido",
  "visita_soporte_confirmada",
  "visita_preventiva_agendada",
  "visita_sin_checkin",
]);
const isTicketTemplate = (code) =>
  typeof code === "string" && (code.startsWith("ticket_") || OTHER_TICKET_TEMPLATES.has(code));

/** Dead letters per Phase-3 service (kit subject dlq.<SERVICE_NAME>; subjects_filter fills state.subjects, N29). */
const DLQ_SUBJECTS = ["dlq.mesa", "dlq.integraciones", "dlq.notificaciones", "dlq.clientes"];
/** Phase 8: one simulated Vijor NetOps delivery through integraciones (signed by the simulator, same ingest path). */
const netops = (path, body) => call("POST", `${INTEGRACIONES}/api/v1/dev/netops/${path}`, body);
/** The newest customer snapshot the simulated NetOps client received for an account (404 before the first push). */
const netopsCustomer = (accountId) => get(`${INTEGRACIONES}/api/v1/dev/netops/customers/${accountId}`);
async function dlqCounts(jsm) {
  const info = await jsm.streams.info("VIJOR_DLQ", { subjects_filter: "dlq.>" });
  const subjects = info.state.subjects ?? {};
  return Object.fromEntries(DLQ_SUBJECTS.map((s) => [s, subjects[s] ?? 0]));
}
const fmtCounts = (c) =>
  Object.entries(c)
    .map(([s, n]) => `${s.slice(4)}=${n}`)
    .join(" ");

/** What a quote and a contract copy from a plan; ventas reads them from its own read model (PLAN_RM). */
const planKey = (p) => [p.visitsIncluded, p.maxUsers, Number(p.price).toFixed(2)].join("|");
const planTerms = (p) =>
  `${visitas(p.visitsIncluded)}, ${p.maxUsers} usuarios, $${Number(p.price).toFixed(2)}`;
/**
 * catalogo's priced plans whose terms differ in ventas' read model, or are missing there. ventas' Phase-2 integration
 * test leaves its fixtures in the live PLAN_RM (Negocio with 2 visits, runbook §5d) and every quote and contract of
 * this run would copy them.
 */
async function catalogDrift() {
  const [plans, sold] = await Promise.all([get(`${CATALOGO}/api/v1/plans`), get(`${VENTAS}/api/v1/catalog`)]);
  const known = new Map((sold?.plans ?? []).map((p) => [p.code, p]));
  const priced = plans.filter((p) => p.price !== null && p.price !== undefined);
  const drift = priced.flatMap((p) => {
    const v = known.get(p.code);
    if (!v) return [`${p.code}: ventas no lo tiene`];
    return planKey(v) === planKey(p) ? [] : [`${p.code}: ventas ${planTerms(v)}; catálogo ${planTerms(p)}`];
  });
  return { plans: priced.length, drift };
}

// ── mesa calendar, re-derived (CONTRACT §F4: the next on-site business day, first free slot) ─────────────────────
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hoursOn = (day, cal) => {
  const [y, m, d] = day.split("-").map(Number);
  return cal.config?.days?.[WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]];
};
/** First Panamá day strictly after today with on-site visits that is not a holiday ('YYYY-MM-DD'). */
function nextOnsiteDay(now, cal) {
  const holidays = new Set((cal.holidays ?? []).map((h) => h.day));
  const today = panamaClock(now);
  for (let i = 1; i <= 60; i++) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i))
      .toISOString()
      .slice(0, 10);
    const hours = hoursOn(day, cal);
    if (hours?.visits && !holidays.has(day) && minutesOf(hours.close) > minutesOf(hours.open)) return day;
  }
  return null;
}
/** Every visit start the calendar offers that day is taken by a visit slot (GET /visits). */
async function dayIsFull(day, cal) {
  const hours = hoursOn(day, cal);
  const starts = (cal.config?.visitStarts ?? []).filter(
    (s) => hours && minutesOf(s) + cal.config.visitDurationMin <= minutesOf(hours.close),
  );
  const from = new Date(Date.parse(`${day}T00:00:00.000Z`) + PANAMA_OFFSET_MS);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  const visits = await get(
    `${MESA}/api/v1/visits?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
  );
  const taken = new Set(
    visits.filter((v) => v.slot?.startAt && panamaDay(v.slot.startAt) === day).map((v) => v.slot.startAt),
  );
  return taken.size >= starts.length;
}

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const phone = "6" + String(Date.now()).slice(-7); // unique per run: the Phase-2 accounts share 6112-4242
const t0 = new Date().toISOString();
const S = {}; // what the steps hand to each other

console.log("\nDemo de la Fase 3: mesa de ayuda, avisos técnicos de Vijor NetOps y técnico en sitio");
console.log(
  "Requisitos: stack arriba (pnpm stack:up: core + auth + pdf); catalogo 3010, ventas 3011, clientes 3012, mesa 3013,\n" +
    "integraciones 3014 (NETOPS_MODE=simulated) y notificaciones 3015 con AUTH_DISABLED=true (mesa con REDIS_URL …/4 y S3_*,\n" +
    "notificaciones con NOTIF_INTERNAL_*); web 3100 (REVALIDATE_SECONDS bajo en dev); seeds de catalogo y mesa;\n" +
    "bash infra/keycloak/seed-dev-users.sh.",
);
console.log(
  `Corrida ${stamp} · WhatsApp del cliente ${phone.slice(0, 4)}-${phone.slice(4)} · inicio ${pa(t0)}`,
);

step(0, "servicios listos, modos simulados y dead letters previas — /health/ready ×6 · /status · VIJOR_DLQ");
let nc;
const abort = async (msg) => {
  console.log(`   \x1b[31m✗ ${msg}\x1b[0m\n   (la demo se detiene antes de crear datos)\n`);
  if (nc) await nc.close().catch(() => undefined);
  process.exit(2);
};
const SERVICES = [
  ["catalogo", CATALOGO],
  ["ventas", VENTAS],
  ["clientes", CLIENTES],
  ["mesa", MESA],
  ["integraciones", INTEGRACIONES],
  ["notificaciones", NOTIF],
];
const notReady = [];
for (const [name, base] of SERVICES) {
  const r = await call("GET", `${base}/health/ready`).catch(() => ({ status: 0 }));
  if (r.status !== 200) notReady.push(`${name} (${r.status || "sin respuesta"})`);
}
if (notReady.length > 0) await abort(`servicios sin /health/ready: ${notReady.join(", ")}`);
let mesaStatus;
let intStatus;
let notifStatus;
try {
  [mesaStatus, intStatus, notifStatus] = await Promise.all([
    get(`${MESA}/api/v1/status`),
    get(`${INTEGRACIONES}/api/v1/status`),
    get(`${NOTIF}/api/v1/status`),
  ]);
} catch (err) {
  await abort(`no se pudo leer /status: ${err instanceof Error ? err.message : String(err)}`);
}
if (notifStatus.whatsappMode !== "simulated" || notifStatus.emailMode !== "simulated") {
  await abort(
    `notificaciones no está en modo simulado (whatsapp=${notifStatus.whatsappMode}, email=${notifStatus.emailMode}): la demo usa números sintéticos (N30)`,
  );
}
let jsm;
let dlqBefore;
try {
  nc = await connect({ servers: NATS_URL, name: "demo-phase3" });
  jsm = await nc.jetstreamManager();
  dlqBefore = await dlqCounts(jsm);
} catch (err) {
  await abort(`NATS ${NATS_URL}: ${err instanceof Error ? err.message : String(err)}`);
}
if (intStatus.mode !== "simulated" || intStatus.devTools !== true) {
  await abort(
    `integraciones no está en modo simulado con el simulador de Vijor NetOps (mode=${intStatus.mode}, devTools=${intStatus.devTools}): los pasos 9 a 12 usan /dev/netops/*`,
  );
}
say(
  `servicios listos · mesa jobs=${mesaStatus.jobsEnabled ? "on" : "off"} · integraciones modo=${intStatus.mode} (entorno ${intStatus.envName}) · DLQ previa: ${fmtCounts(dlqBefore)}`,
);
if (!notifStatus.internalWhatsapp || !notifStatus.internalEmail) {
  say(
    "\x1b[33maviso: NOTIF_INTERNAL_WHATSAPP o NOTIF_INTERNAL_EMAIL sin configurar: faltarán alertas internas (pasos 4 y 8)\x1b[0m",
  );
}
const home = await call("GET", `${WEB}/`).catch(() => ({ status: 0 }));
if (home.status !== 200)
  say(
    `\x1b[33maviso: el sitio ${WEB} responde ${home.status || "nada"}: el paso 14 no podrá ver las promesas\x1b[0m`,
  );
// ventas must quote with the catalogue in force before anything is created: catalogo POST /admin/republish rebuilds
// ventas' read models, as the catalogo seed does (the "seeds de catalogo" prerequisite)
try {
  let cmp = await catalogDrift();
  if (cmp.drift.length === 0) say(`catálogo de ventas igual al de catalogo (${cmp.plans} planes)`);
  else {
    say(
      `\x1b[33mventas cotiza con otro catálogo (${cmp.drift.join(" · ")}): se republica el catálogo antes de crear datos\x1b[0m`,
    );
    const rep = await post(`${CATALOGO}/api/v1/admin/republish`);
    cmp =
      (await waitFor(async () => {
        const c = await catalogDrift();
        return c.drift.length === 0 ? c : undefined;
      })) ?? (await catalogDrift());
    if (cmp.drift.length > 0)
      await abort(
        `ventas no tomó el catálogo republicado (${cmp.drift.join(" · ")}): revisa /tmp/ventas.log (consumidor de catalogo.*)`,
      );
    say(`catálogo republicado (${rep?.plans ?? "?"} planes): ventas cotiza con el catálogo vigente`);
  }
} catch (err) {
  await abort(
    `no se pudo verificar el catálogo de ventas contra catalogo: ${err instanceof Error ? err.message : String(err)}`,
  );
}

await runStep(
  1,
  "cadena de la Fase 2 con un cliente nuevo: lead → cotización → aceptación → firma → cuenta en clientes → mesa e integraciones (Vijor NetOps simulado)",
  async () => {
    const company = `Demo Fase 3 ${stamp}, S.A.`;
    const email = `demo3+${stamp}@vijor.test`;
    const lead = await post(`${VENTAS}/api/v1/leads/manual`, {
      name: `Ana Demo ${stamp}`,
      company,
      phone,
      email,
      need: "combo",
      users: 15,
    });
    const quote = await post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, {
      supportPlanCode: "negocio",
      users: 15,
      internetSites: ["Sede principal"],
    });
    const sent = await post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
    const accepted = await post(`${VENTAS}/api/v1/quotes/${quote.id}/public/accept?token=${sent.token}`, {
      company,
      ruc: `155${stamp}-1-2020`,
      dv: "45",
      legalRepresentative: "Ana Pérez",
      billingEmail: email,
      whatsapp: phone,
      sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }],
      consent: true,
      turnstileToken: "demo",
    });
    await post(
      `${VENTAS}/api/v1/contracts/${accepted.contractId}/public/otp?token=${accepted.contractToken}`,
      { channel: "whatsapp" },
    );
    const otp = await waitFor(async () =>
      (await msgs("templateCode=firma_otp&limit=50")).find(
        (m) => m.correlation?.contractId === accepted.contractId,
      ),
    );
    const code = need(/\b(\d{6})\b/.exec(otp?.body ?? "")?.[1], "el código de firma (mensaje firma_otp)");
    await post(
      `${VENTAS}/api/v1/contracts/${accepted.contractId}/public/sign?token=${accepted.contractToken}`,
      {
        code,
        signerName: "Ana Pérez",
        signerIdType: "cedula",
        signerIdNumber: "8-123-4567",
        signerRole: "Gerente general",
        accepted: true,
        authorityDeclared: true,
        remoteAccessAuthorized: true,
      },
    );
    const listed = need(
      await waitFor(async () =>
        (await get(`${CLIENTES}/api/v1/accounts`)).find((a) => a.company === company),
      ),
      "la cuenta en clientes (alta automática)",
    );
    const acc = await get(`${CLIENTES}/api/v1/accounts/${listed.id}`);
    S.account = acc;
    S.siteId = acc.sites?.[0]?.id;
    const soporte = acc.contracts?.find((c) => c.kind === "soporte");
    const internet = acc.contracts?.find((c) => c.kind === "internet");
    // Included visits are catalogue data, never a fixed number (CONTRACT §12.1 amendment 2026-11-07: Básico 1,
    // Negocio 1, Empresa 2): steps 1, 6, 7 and 8 use the plan's value, and step 14 checks every plan card.
    const planVisits = (await get(`${CATALOGO}/api/v1/plans/negocio`))?.visitsIncluded;
    S.included = Number.isInteger(planVisits) && planVisits >= 1 ? planVisits : undefined;
    check(
      soporte?.planCode === "negocio" &&
        soporte?.users === 15 &&
        S.included !== undefined &&
        soporte?.visitsIncluded === S.included,
      `contrato de soporte Negocio con 15 usuarios y ${visitas(planVisits)} al mes, como el plan del catálogo (el contrato dice ${soporte?.visitsIncluded ?? "?"})`,
      1,
    );
    check(internet, "contrato de internet", 1);
    check(S.siteId, "sede de la cuenta", 1);
    const welcomed = await waitFor(
      async () => (await msgs(`accountId=${acc.id}&templateCode=bienvenida_cliente`)).length > 0,
    );
    check(welcomed, "notificaciones conoce la cuenta (bienvenida enviada)", 1);
    const rep = await post(`${CLIENTES}/api/v1/admin/republish`);
    const quota = await waitFor(async () => {
      const q = await get(`${MESA}/api/v1/accounts/${acc.id}/visit-quota`);
      return q.included === S.included && q.used === 0 ? q : undefined;
    });
    check(quota, `mesa: cupo del mes 0/${S.included ?? "?"}`, 1);
    // Phase 8: integraciones pushes the customer snapshot to Vijor NetOps (simulated client: nothing leaves the ERP)
    const synced = await waitFor(async () => {
      const c = await netopsCustomer(acc.id);
      const site = c.body?.sites?.find((s) => s.name === "Sede principal");
      return c.body?.status === "activo" && c.body?.services?.support && site?.conecta === true ? c : undefined;
    });
    check(synced, "integraciones: cliente enviado a Vijor NetOps (simulado) con su sede de Conecta", 1);
    say(
      `cuenta ${acc.id} · soporte ${soporte?.planName ?? "?"} (${soporte?.users ?? "?"} usuarios, ${visitas(soporte?.visitsIncluded)}/mes)` +
        `${internet ? " + internet" : ""} · mesa: cupo ${quota ? `${quota.used}/${quota.included}` : "sin sincronizar"} · ` +
        `Vijor NetOps (simulado): ${synced ? "cliente enviado" : "sin enviar"} · republicadas ${rep?.accounts ?? "?"} cuentas`,
    );
  },
);

await runStep(
  2,
  "WhatsApp del cliente → ticket con número, clasificación y respuesta automática — POST /dev/whatsapp/inbound (notificaciones)",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, {
      from: `507${phone}`,
      text: "No tenemos internet en la oficina, nadie puede trabajar",
      name: "Ana Pérez",
    });
    const t = need(
      await waitFor(async () => (await get(`${MESA}/api/v1/tickets?accountId=${acc}&channel=whatsapp`))[0]),
      "el ticket de WhatsApp en mesa",
    );
    S.wa = t;
    check(t.channel === "whatsapp", `canal whatsapp (es ${t.channel})`, 2);
    check(t.kind === "incidente", `clasificado como incidente (es ${t.kind})`, 2);
    check(t.priority === "critica", `prioridad crítica (es ${t.priority})`, 2);
    check(TK.test(t.number ?? ""), `número TK-AAAA-NNNN (es ${t.number})`, 2);
    const ack = await waitFor(async () => (await msgs(`ticketId=${t.id}&templateCode=ticket_abierto`))[0]);
    check(ack?.body?.includes(t.number), "respuesta automática ticket_abierto con el número del ticket", 2);
    say(
      `${t.number} · ${t.channel} · ${t.kind} · ${prio(t.priority)} · primera respuesta vence ${pa(t.sla?.responseDueAt)}`,
    );
    say(`respuesta automática: "${ack ? firstLine(ack.body) : "(no llegó)"}"`);
  },
);

await runStep(3, "un segundo mensaje se agrega al mismo ticket, sin número nuevo", async () => {
  const acc = need(S.account?.id, "la cuenta (paso 1)");
  const id = need(S.wa?.id, "el ticket de WhatsApp (paso 2)");
  await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, {
    from: `507${phone}`,
    text: "Ya reiniciamos el router y sigue igual",
    name: "Ana Pérez",
  });
  const inbound = (d) => (d.events ?? []).filter((e) => e.kind === "mensaje" && e.direction === "in").length;
  const t = await waitFor(async () => {
    const d = await get(`${MESA}/api/v1/tickets/${id}`);
    return inbound(d) >= 2 ? d : undefined;
  });
  check(t, "el segundo mensaje quedó en el ticket", 3);
  const list = await get(`${MESA}/api/v1/tickets?accountId=${acc}&channel=whatsapp`);
  check(list.length === 1, `un solo ticket de WhatsApp (hay ${list.length})`, 3);
  check(!t || t.number === S.wa.number, "mismo número de ticket", 3);
  await sleep(2000); // an acknowledgement, when mesa decides one (N17), is queued right after the update
  const acked = (await msgs(`ticketId=${id}&templateCode=ticket_mensaje_agregado`)).length > 0;
  say(
    `mismo ticket ${S.wa.number}: ${t ? inbound(t) : "?"} mensajes del cliente · aviso de mensaje agregado: ${acked ? "sí" : "no"} (regla de 4 h)`,
  );
});

await runStep(
  4,
  "reloj hábil: escalamientos 60/90 e incumplimiento de respuesta (reloj simulado) — POST /dev/tickets/:id/sla/evaluate",
  async () => {
    const id = need(S.wa?.id, "el ticket de WhatsApp (paso 2)");
    const t = await get(`${MESA}/api/v1/tickets/${id}`);
    const e60 = t.sla?.escalations?.find((e) => e.level === 60);
    const e90 = t.sla?.escalations?.find((e) => e.level === 90);
    need(e60 && e90 && t.sla?.responseDueAt, "los niveles 60/90 y el vencimiento de respuesta del ticket");
    const evaluate = (at) => post(`${MESA}/api/v1/dev/tickets/${id}/sla/evaluate`, { at });
    const r60 = await evaluate(e60.at);
    const r90 = await evaluate(e90.at);
    const rDue = await evaluate(new Date(Date.parse(t.sla.responseDueAt) + 60_000).toISOString());
    check(r60.escalated?.includes(60), "escalamiento de nivel 60", 4);
    check(r90.escalated?.includes(90), "escalamiento de nivel 90", 4);
    check(rDue.breached?.includes("respuesta"), "incumplimiento de respuesta registrado", 4);
    // internal notices (CONTRACT §8.1 dedupe keys): level 60 WhatsApp only, level 90 and the breach WhatsApp + email
    const want = [
      `ticket_escalado:${id}:60:whatsapp`,
      `ticket_escalado:${id}:90:whatsapp`,
      `ticket_escalado:${id}:90:email`,
      `sla_incumplido:${id}:respuesta:whatsapp`,
      `sla_incumplido:${id}:respuesta:email`,
    ];
    const keysNow = async () =>
      new Set(
        [
          ...(await msgs(`ticketId=${id}&templateCode=ticket_escalado`)),
          ...(await msgs(`ticketId=${id}&templateCode=sla_incumplido`)),
        ].map((m) => m.dedupeKey),
      );
    const keys =
      (await waitFor(async () => {
        const k = await keysNow();
        return want.every((w) => k.has(w)) ? k : undefined;
      })) ?? (await keysNow());
    const ok60 = check(
      keys.has(want[0]) && !keys.has(`ticket_escalado:${id}:60:email`),
      "nivel 60 → coordinación por WhatsApp interno (sin correo)",
      4,
    );
    const ok90 = check(
      keys.has(want[1]) && keys.has(want[2]),
      "nivel 90 → administración por WhatsApp + correo",
      4,
    );
    const okBreach = check(
      keys.has(want[3]) && keys.has(want[4]),
      "incumplimiento → administración por WhatsApp + correo",
      4,
    );
    const rows = (await outbox(MESA, "mesa.sla.incumplido.v1")).filter((r) => r.payload?.ticketId === id);
    const okEvent = check(
      rows.length === 1 && rows[0]?.payload?.kind === "respuesta" && rows[0]?.payload?.simulated === true,
      `un mesa.sla.incumplido de respuesta con simulated: true (hay ${rows.length})`,
      4,
    );
    say(
      `nivel 60 → ${ok60 ? "coordinación (WhatsApp interno)" : "aviso incompleto"} · nivel 90 → ${ok90 ? "administración (WhatsApp + correo)" : "aviso incompleto"} · ` +
        `incumplimiento de respuesta ${okBreach && okEvent ? "registrado (reloj simulado)" : "incompleto"}`,
    );
  },
);

await runStep(
  5,
  "respuesta del equipo al cliente — POST /tickets/:id/events {kind: mensaje} (mesa) → ticket_respuesta",
  async () => {
    const id = need(S.wa?.id, "el ticket de WhatsApp (paso 2)");
    await post(`${MESA}/api/v1/tickets/${id}/events`, {
      kind: "mensaje",
      body: "Hola, Ana: ya estamos revisando tu enlace de forma remota.",
    });
    const t = await get(`${MESA}/api/v1/tickets/${id}`);
    check(t.sla?.firstResponseAt, "primera respuesta registrada", 5);
    const reply = await waitFor(async () =>
      (await msgs(`ticketId=${id}&templateCode=ticket_respuesta`)).find(
        (m) => m.providerId && m.status !== "queued",
      ),
    );
    check(reply, "el cliente recibió ticket_respuesta", 5);
    check(!reply || reply.correlation?.ticketId === id, "el mensaje lleva correlation.ticketId", 5);
    say(
      `primera respuesta ${pa(t.sla?.firstResponseAt)} · el cliente la recibió (${short(reply?.providerId)})`,
    );
  },
);

await runStep(
  6,
  "visita en sitio al siguiente día hábil, primer horario libre — POST /tickets/:id/visits (mesa)",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    const id = need(S.wa?.id, "el ticket de WhatsApp (paso 2)");
    const account = await get(`${CLIENTES}/api/v1/accounts/${acc}`);
    S.siteId = need(account.sites?.[0]?.id, "la sede de la cuenta (clientes)");
    const cal = await get(`${MESA}/api/v1/calendar`);
    const expected = nextOnsiteDay(new Date(), cal);
    const r = await post(`${MESA}/api/v1/tickets/${id}/visits`, { siteId: S.siteId });
    S.v1 = r.visit;
    const day = panamaDay(r.visit.scheduledAt);
    let where = "siguiente día hábil, primer horario libre";
    if (day !== expected) {
      const full = expected ? await dayIsFull(expected, cal) : false;
      check(
        full,
        `la visita quedó el ${day} pero el siguiente día hábil (${expected}) tiene horarios libres`,
        6,
      );
      where = `el ${expected} estaba lleno: primer horario libre siguiente`;
    }
    check(
      expected && r.onsiteDueAt && panamaDay(r.onsiteDueAt) === expected,
      "atención en sitio vence al cierre del siguiente día hábil",
      6,
    );
    check(r.billableExtra === false, "visita incluida en el plan", 6);
    check(
      r.quota?.committed === 1 && r.quota?.included === S.included,
      `cupo 1/${S.included} (es ${r.quota?.committed}/${r.quota?.included})`,
      6,
    );
    const notice = await waitFor(async () =>
      (await msgs(`ticketId=${id}&templateCode=visita_soporte_confirmada`)).find(
        (m) => m.correlation?.visitId === r.visit.id,
      ),
    );
    check(notice, "aviso visita_soporte_confirmada al cliente", 6);
    say(
      `visita ${pa(r.visit.scheduledAt)} con ${r.visit.technician?.name ?? "—"} (${where}) · en sitio vence ${pa(r.onsiteDueAt)} · ` +
        `cupo ${r.quota?.committed ?? "?"}/${r.quota?.included ?? "?"} · aviso ${notice ? "enviado" : "no enviado"}`,
    );
  },
);

await runStep(
  7,
  "llegada y salida del técnico (idempotentes), cupo y equipo — POST /visits/:id/checkin · /checkout · /accounts/:id/equipment",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    const v1 = need(S.v1?.id, "la primera visita (paso 6)");
    const at = new Date().toISOString();
    const checkinBody = {
      clientEventId: randomUUID(),
      at,
      sentAt: at,
      geo: { lat: 8.9824, lng: -79.5199, accuracyM: 12 },
    };
    const first = await call("POST", `${MESA}/api/v1/visits/${v1}/checkin`, checkinBody);
    const again = await call("POST", `${MESA}/api/v1/visits/${v1}/checkin`, checkinBody);
    check(
      first.status === 200 && first.body?.status === "en_sitio",
      `llegada → en_sitio (HTTP ${first.status} ${first.ok ? first.body?.status : detail(first.body)})`,
      7,
    );
    check(
      again.status === 200 && again.headers.get("idempotent-replayed") === "true",
      `la repetición responde Idempotent-Replayed: true (HTTP ${again.status})`,
      7,
    );
    const same = canon(again.body) === canon(first.body);
    check(same, "la repetición devuelve la misma respuesta", 7);
    const outAt = new Date().toISOString();
    const out = await post(`${MESA}/api/v1/visits/${v1}/checkout`, {
      clientEventId: randomUUID(),
      at: outAt,
      sentAt: outAt,
      summary: "Se cambió el cable del router; enlace estable.",
    });
    check(out.status === "hecha", `visita hecha (es ${out.status})`, 7);
    const q = await get(
      `${MESA}/api/v1/accounts/${acc}/visit-quota?period=${S.v1.period ?? periodOf(S.v1.scheduledAt)}`,
    );
    check(
      q.used === 1 && q.included === S.included,
      `cupo usado 1/${S.included} (es ${q.used}/${q.included})`,
      7,
    );
    const eq = await post(`${MESA}/api/v1/accounts/${acc}/equipment`, {
      clientEventId: randomUUID(),
      type: "router",
      hostname: "router-principal",
      serial: `RT-${stamp}`,
      siteId: S.siteId,
      visitId: v1,
    });
    const listed = (await get(`${MESA}/api/v1/accounts/${acc}/equipment`)).some(
      (e) => e.id === eq.id && e.source === "manual",
    );
    check(listed, "equipo listado en la cuenta (source manual)", 7);
    const published = (await outbox(MESA, "mesa.equipo.inventariado.v1")).some(
      (r) => r.payload?.accountId === acc && r.payload?.equipment?.some((e) => e.equipmentId === eq.id),
    );
    check(published, "mesa.equipo.inventariado publicado", 7);
    say(
      `llegada ${pa(first.body?.checkinAt)} (repetido: ${same ? "misma respuesta" : "respuesta distinta"}) · visita ${out.status} · cupo ${q.used}/${q.included} · ` +
        `equipo ${eq.hostname} ${listed && published ? "registrado y publicado" : "incompleto"}`,
    );
  },
);

const ORDINAL = { 2: "segunda", 3: "tercera", 4: "cuarta", 5: "quinta" };

await runStep(
  8,
  "visitas incluidas hasta completar el cupo, alerta por llegada no marcada, visita extra y visita preventiva automática",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    const id = need(S.wa?.id, "el ticket de WhatsApp (paso 2)");
    need(S.v1?.id, "la primera visita (paso 6)");
    const included = need(S.included, "las visitas incluidas del plan (paso 1)");
    const book = () => post(`${MESA}/api/v1/tickets/${id}/visits`, { siteId: S.siteId });
    const periodOfVisit = (v) => v.period ?? periodOf(v.scheduledAt);
    // the rest of the month's included visits (none for a 1-visit plan such as Negocio), then the quota
    S.more = [];
    for (let k = 2; k <= included; k++) {
      const r = await book();
      S.more.push(r.visit);
      check(r.billableExtra === false, `visita ${k} de ${included} dentro del plan`, 8);
    }
    const qPeriod = periodOfVisit(S.more.at(-1) ?? S.v1);
    const q2 = await get(`${MESA}/api/v1/accounts/${acc}/visit-quota?period=${qPeriod}`);
    const committed = [S.v1, ...S.more].filter((v) => periodOfVisit(v) === qPeriod).length; // a month boundary splits them
    check(
      q2.committed === committed && q2.included === included,
      `cupo ${committed}/${included} (es ${q2.committed}/${q2.included})`,
      8,
    );
    /** The missing check-in watch on a scheduled visit of this step (simulated clock: start + 16 min). */
    const watch = async (visit) => {
      const w = await post(`${MESA}/api/v1/dev/visits/${visit.id}/checkin-watch`, {
        at: new Date(Date.parse(visit.scheduledAt) + 16 * 60_000).toISOString(),
      });
      check(w.alerted === true, `sin llegada a los 15 min → alerta (resultado ${w.reason})`, 8);
      const rows = await waitFor(async () => {
        const found = (await msgs(`ticketId=${id}&templateCode=visita_sin_checkin`)).filter(
          (m) => m.correlation?.visitId === visit.id,
        );
        return found.length > 0 ? found : undefined;
      });
      check(rows, "alerta interna visita_sin_checkin", 8);
      return rows;
    };
    let alert = S.more.length > 0 ? await watch(S.more.at(-1)) : undefined;
    const r3 = await book();
    S.extra = r3.visit;
    const extraLabel = ORDINAL[included + 1] ? `${ORDINAL[included + 1]} visita` : `visita ${included + 1}`;
    check(r3.billableExtra === true, `${extraLabel} marcada como extra`, 8);
    const extra = (await outbox(MESA, "mesa.visita_extra.requerida.v1")).find(
      (r) => r.payload?.visitId === r3.visit.id,
    );
    check(extra, "mesa.visita_extra.requerida publicado", 8);
    // the event carries the plan's quota: every included visit committed (CONTRACT §12.1 amendment 2026-11-07)
    check(
      !extra || (extra.payload.visitsUsed === included && extra.payload.visitsIncluded === included),
      `el evento lleva el cupo del plan ${included}/${included} (es ${extra?.payload?.visitsUsed}/${extra?.payload?.visitsIncluded})`,
      8,
    );
    // Amendment A1 (non-blocking print, contract §6.5): ventas quotes the extra visit automatically from the
    // contract's price snapshot; the quote is voided when step [13] cancels the visit (it is never billed, P2).
    const auto = await waitFor(async () => {
      const qs = await get(`${VENTAS}/api/v1/quotes?kind=visita_extra&visitId=${r3.visit.id}`);
      const list = Array.isArray(qs) ? qs : (qs?.items ?? []);
      return list[0];
    }, 15);
    say(
      auto
        ? `cotización automática ${auto.number ?? "COT-?"} (visita adicional, $${auto.total ?? "?"}) enviada; aceptación hasta ${pa(auto.validUntil)}`
        : "cotización automática de la visita adicional: aún no aparece en ventas (informativo)",
    );
    if (S.more.length === 0) alert = await watch(r3.visit); // a 1-visit plan: the last booked (extra) visit is watched
    const period = nextPeriod(periodOfVisit(r3.visit)); // a month without committed visits
    S.preventivePeriod = period;
    const run1 = await post(`${MESA}/api/v1/jobs/preventive-visits`, { period, accountId: acc });
    const booked = run1.visits?.find((v) => v.accountId === acc);
    S.p1 = booked?.visitId;
    const run2 = await post(`${MESA}/api/v1/jobs/preventive-visits`, { period, accountId: acc });
    check(run1.booked === 1 && booked, `preventiva de ${period} agendada (booked ${run1.booked})`, 8);
    check(
      run2.booked === 0 && run2.skipped?.ya_existe === 1,
      `segunda corrida sin nada nuevo (booked ${run2.booked}, ya_existe ${run2.skipped?.ya_existe})`,
      8,
    );
    say(
      `cupo ${q2.committed}/${q2.included} (${q2.used} hecha, ${q2.reserved} agendada) · sin llegada a los 15 min → ` +
        `${alert ? `alerta interna (${alert.map((m) => CHANNEL_LABEL[m.channel] ?? m.channel).join(" + ")})` : "sin alerta"} · ` +
        `${extraLabel}: ${r3.billableExtra ? "visita extra: cotizar" : "dentro del plan"} (${extra ? `evento publicado, ${extra.payload.visitsUsed}/${extra.payload.visitsIncluded}` : "sin evento"}) · ` +
        `preventiva de ${monthName(period)} agendada sola para ${pa(booked?.scheduledAt)}; segunda corrida: ${run2.booked === 0 ? "nada nuevo" : `${run2.booked} más`}`,
    );
  },
);

await runStep(
  9,
  "aviso técnico de Vijor NetOps → ticket en la misma cola → resolución desde NetOps — POST /dev/netops/tickets · /resolve (integraciones)",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    const r = await netops("tickets", {
      accountId: acc,
      kind: "device_alert",
      severity: "critical",
      title: "SRV-ARCHIVOS dejó de reportar",
    });
    check(r.status === 200 && r.body?.status === "procesado", `aviso procesado (HTTP ${r.status} ${r.body?.status ?? detail(r.body)})`, 9);
    const ticketId = need(r.body?.ticketId, "el ticketId pre-asignado por integraciones");
    S.alertExt = r.body.externalId;
    const t = await waitFor(() => get(`${MESA}/api/v1/tickets/${ticketId}`));
    check(
      t?.channel === "monitor" && t?.kind === "alerta_rmm" && t?.priority === "alta",
      `ticket monitor · alerta técnica · alta (es ${t?.channel}/${t?.kind}/${t?.priority})`,
      9,
    );
    check(TK.test(t?.number ?? ""), "misma numeración TK-AAAA-NNNN", 9);
    check(t?.externalRef === `netops:${S.alertExt}`, `external_ref netops:<id> (es ${t?.externalRef})`, 9);
    // the same NetOps id in a new delivery creates nothing (mesa: id exists → no-op)
    const again = await netops("tickets", {
      accountId: acc,
      kind: "device_alert",
      severity: "critical",
      title: "SRV-ARCHIVOS dejó de reportar",
      externalId: S.alertExt,
    });
    await sleep(2000);
    const sameRef = await get(
      `${MESA}/api/v1/tickets?accountId=${acc}&externalRef=${encodeURIComponent(`netops:${S.alertExt}`)}`,
    );
    check(again.status === 200 && sameRef.length === 1, `el mismo aviso otra vez: un solo ticket (hay ${sameRef.length})`, 9);
    const res = await netops(`tickets/${encodeURIComponent(S.alertExt)}/resolve`, { cause: "El servidor volvió a reportar" });
    check(res.status === 200, `resolución aceptada (HTTP ${res.status})`, 9);
    const solved = await waitFor(async () => {
      const d = await get(`${MESA}/api/v1/tickets/${ticketId}`);
      return d.status === "resuelto" ? d : undefined;
    });
    check(solved?.resolutionCode === "alerta_resuelta", "ticket resuelto por Vijor NetOps (alerta_resuelta)", 9);
    const told = (await msgs(`ticketId=${ticketId}`)).filter((m) => m.toAddr?.includes(phone));
    check(told.length === 0, `el ERP no avisó al cliente (NetOps tiene su propio WhatsApp; hay ${told.length})`, 9);
    say(
      `aviso de NetOps → ${t?.number ?? "TK-?"} canal ${t?.channel ?? "?"} en la misma cola · mismo aviso repetido: ${sameRef.length === 1 ? "nada nuevo" : "duplicado"} · ` +
        `ticket ${solved ? "resuelto desde NetOps" : "sin resolver"} · sin mensajes del ERP al cliente`,
    );
  },
);

await runStep(
  10,
  "respaldo fallido reportado por NetOps → ticket; la entrega repetida no duplica y la nota llega al mismo ticket — /dev/netops/tickets · /update",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    const deliveryId = `demo3-${stamp}-backup`;
    const body = {
      accountId: acc,
      kind: "backup_failed",
      severity: "warning",
      title: "Respaldo fallido en SRV-ARCHIVOS",
      detail: "La tarea de respaldo nocturno falló",
      deliveryId,
    };
    const first = await netops("tickets", body);
    const ticketId = need(first.body?.ticketId, "el ticket del respaldo fallido");
    S.backupExt = first.body.externalId;
    const t = need(await waitFor(() => get(`${MESA}/api/v1/tickets/${ticketId}`)), "el ticket de respaldo en mesa");
    check(
      t.subject === "Aviso técnico: Respaldo fallido en SRV-ARCHIVOS" && t.kind === "alerta_rmm" && t.priority === "media",
      `ticket "${t.subject}" · ${t.kind} · ${t.priority}`,
      10,
    );
    // NetOps retries the same delivery (same X-NetOps-Delivery): the stored outcome is replayed
    const dup = await netops("tickets", { ...body, externalId: S.backupExt });
    check(
      dup.status === 200 && dup.body?.status === "duplicado" && dup.body?.stored === "procesado",
      `la entrega repetida responde duplicado (es ${dup.body?.status}/${dup.body?.stored})`,
      10,
    );
    const sistema = (d) => (d.events ?? []).filter((e) => e.kind === "sistema").length;
    const before = sistema(t);
    const note = await netops(`tickets/${encodeURIComponent(S.backupExt)}/update`, {
      note: "Se relanzó la tarea de respaldo; NetOps vigila la próxima corrida.",
    });
    check(note.status === 200, `nota aceptada (HTTP ${note.status})`, 10);
    const t2 = await waitFor(async () => {
      const d = await get(`${MESA}/api/v1/tickets/${ticketId}`);
      return sistema(d) > before ? d : undefined;
    });
    check(t2, "la nota de NetOps quedó en el mismo ticket", 10);
    check(t2?.status !== "resuelto", "una nota no resuelve el ticket", 10);
    const sameRef = await get(
      `${MESA}/api/v1/tickets?accountId=${acc}&externalRef=${encodeURIComponent(`netops:${S.backupExt}`)}`,
    );
    check(sameRef.length === 1, `un solo ticket de respaldo (hay ${sameRef.length})`, 10);
    say(
      `${t.number} "${t.subject}" · ${t.kind} · ${t.priority} · entrega repetida: ${dup.body?.status ?? "?"} · ` +
        `nota de NetOps: ${t2 ? "en el mismo ticket" : "no llegó"}`,
    );
  },
);

await runStep(
  11,
  "uso mensual de NetOps → usuarios facturados en clientes (conteo de equipos) — POST /dev/netops/usage (integraciones)",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    const period = periodOf(new Date());
    const userCount = (counted) =>
      waitFor(async () =>
        (await get(`${CLIENTES}/api/v1/accounts/${acc}/user-counts`)).find(
          (r) => r.period === period && r.counted === counted,
        ),
      );
    const usersEvents = async () =>
      (await outbox(CLIENTES, "clientes.usuarios.actualizados.v1")).filter(
        (r) => r.payload?.accountId === acc && r.payload?.period === period,
      );
    // the signed contract bills the device count (servers excluded): usersCounted is informative (Phase 8, B1)
    const u1r = await netops("usage", { accountId: acc, period, devicesCounted: 3, usersCounted: 5, servers: 1 });
    check(u1r.status === 200 && u1r.body?.status === "procesado", `uso 3 equipos procesado (${u1r.body?.status ?? detail(u1r.body)})`, 11);
    const u1 = await userCount(3);
    check(u1?.billed === 15 && u1?.source === "netops", `se facturan 15, el mínimo del plan, fuente netops (es ${u1?.billed}/${u1?.source})`, 11);
    check((await usersEvents()).length === 0, "conteo 3: sin evento clientes.usuarios.actualizados", 11);
    const u2r = await netops("usage", { accountId: acc, period, devicesCounted: 20, usersCounted: 25, servers: 1 });
    check(u2r.status === 200 && u2r.body?.status === "procesado", `uso corregido a 20 equipos (${u2r.body?.status ?? detail(u2r.body)})`, 11);
    const u2 = await userCount(20);
    check(u2?.billed === 20, `se facturan 20 (los equipos, no los 25 usuarios; es ${u2?.billed})`, 11);
    const ev = await waitFor(async () => {
      const rows = await usersEvents();
      return rows.length > 0 ? rows : undefined;
    });
    const p = ev?.[0]?.payload;
    check(
      ev?.length === 1 && p?.users === 20 && p?.contractedUsers === 15 && p?.billedUsers === 20 && p?.source === "netops_count",
      `un clientes.usuarios.actualizados {usuarios 20, contratados 15, facturados 20, netops_count} (hay ${ev?.length ?? 0})`,
      11,
    );
    // the same values again: nothing new
    const u3r = await netops("usage", { accountId: acc, period, devicesCounted: 20, usersCounted: 25, servers: 1 });
    await sleep(2000);
    check(u3r.status === 200 && (await usersEvents()).length === 1, "los mismos valores otra vez: ningún evento nuevo", 11);
    say(
      `uso de NetOps 3 equipos → se facturan ${u1?.billed ?? "?"} (mínimo del plan), sin evento · ` +
        `20 equipos (25 usuarios) → se facturan ${u2?.billed ?? "?"} → clientes.usuarios.actualizados (usuarios ${p?.users ?? "?"}, ${p?.source ?? "?"})`,
    );
  },
);

await runStep(
  12,
  "internet caído reportado por NetOps → ticket crítico + reclamo al operador como nota; el ERP no avisa al cliente ni al operador — /dev/netops/tickets · /claims · /resolve",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    const siteId = need(S.siteId, "la sede de la cuenta (paso 1)");
    const r = await netops("tickets", {
      accountId: acc,
      siteId,
      kind: "link_down",
      severity: "critical",
      title: "Enlace sin respuesta",
    });
    const ticketId = need(r.body?.ticketId, "el ticket de internet caído");
    const ext = r.body.externalId;
    const t = await waitFor(() => get(`${MESA}/api/v1/tickets/${ticketId}`));
    check(
      t?.channel === "monitor" && t?.kind === "enlace" && t?.priority === "critica" && t?.subject === "Internet caído en Sede principal",
      `ticket monitor · enlace · crítica "Internet caído en Sede principal" (es ${t?.channel} · ${t?.kind} · ${t?.priority} "${t?.subject}")`,
      12,
    );
    const claim = await netops("claims", {
      accountId: acc,
      siteId,
      claimNumber: `RCL-${stamp}`,
      creditRequested: true,
      ticketExternalId: ext,
    });
    check(claim.status === 200 && claim.body?.status === "procesado", `reclamo procesado (${claim.body?.status ?? detail(claim.body)})`, 12);
    const noted = await waitFor(async () =>
      (await get(`${MESA}/api/v1/tickets/${ticketId}`)).events?.find(
        (e) => e.kind === "sistema" && e.body?.startsWith("Reclamo al operador registrado en Vijor NetOps"),
      ),
    );
    check(noted, "nota del reclamo al operador en el ticket", 12);
    const res = await netops(`tickets/${encodeURIComponent(ext)}/resolve`, { durationMin: 12, cause: "Corte del operador" });
    check(res.status === 200, `resolución aceptada (HTTP ${res.status})`, 12);
    const solved = await waitFor(async () => {
      const d = await get(`${MESA}/api/v1/tickets/${ticketId}`);
      return d.status === "resuelto" ? d : undefined;
    });
    check(solved?.resolutionCode === "recuperado", "ticket resuelto (recuperado)", 12);
    await sleep(2000);
    const sent = await msgs(`ticketId=${ticketId}`);
    const technical = sent.filter(
      (m) => m.templateCode?.startsWith("enlace_") || m.templateCode?.startsWith("reclamo_operador") || m.toAddr?.includes(phone),
    );
    check(
      technical.length === 0,
      `ningún aviso de enlace, reclamo ni mensaje al cliente desde el ERP (hay ${technical.length}: ${technical.map((m) => m.templateCode).join(", ")})`,
      12,
    );
    const facturacionNothing = (await outbox(INTEGRACIONES, "integraciones.ticket.actualizado.v1")).some(
      (x) => x.payload?.ticketId === ticketId && x.payload?.action === "reclamo_operador",
    );
    check(facturacionNothing, "el reclamo solo produce integraciones.ticket.actualizado (nada para facturación)", 12);
    say(
      `internet caído → ${t?.number ?? "TK-?"} ${t?.channel ?? "?"} · ${t?.kind ?? "?"} · ${prio(t?.priority)} · reclamo ${noted ? "anotado" : "sin nota"} · ` +
        `ticket ${solved ? "resuelto (recuperado)" : "sin resolver"} · avisos al cliente y al operador: de Vijor NetOps, no del ERP`,
    );
  },
);

await runStep(
  13,
  "resolución con resumen al cliente; una sola cola y numeración; correlación de los mensajes; limpieza de la demo",
  async () => {
    const acc = need(S.account?.id, "la cuenta (paso 1)");
    if (S.wa?.id) {
      await attempt(13, "resolver el ticket de WhatsApp", async () => {
        const done = await post(`${MESA}/api/v1/tickets/${S.wa.id}/resolve`, {
          resolutionCode: "resuelto_remoto",
          note: "Router reemplazado; enlace estable.",
          customerSummary: "Cambiamos el cable del router y el enlace quedó estable.",
        });
        check(done.status === "resuelto", `ticket de WhatsApp resuelto (es ${done.status})`, 13);
        const msg = await waitFor(
          async () => (await msgs(`ticketId=${S.wa.id}&templateCode=ticket_resuelto`))[0],
        );
        check(
          msg?.body?.includes("Cambiamos el cable del router") && !msg.body.includes("Router reemplazado"),
          "ticket_resuelto lleva el resumen para el cliente, nunca la nota interna",
          13,
        );
      });
    } else check(false, "omitido: falta el ticket de WhatsApp (paso 2)", 13);
    // clean-up: no demo ticket stays open and no demo visit may keep a slot
    const open =
      (await attempt(13, "listar los tickets abiertos de la cuenta", () =>
        get(`${MESA}/api/v1/tickets?accountId=${acc}&open=true&limit=50`),
      )) ?? [];
    const conflictCode = (r) => (r.status === 409 ? r.body?.errors?.[0]?.code : undefined);
    for (const t of open) {
      await attempt(13, `resolver ${t.number}`, async () => {
        const r = await call("POST", `${MESA}/api/v1/tickets/${t.id}/resolve`, {
          resolutionCode: "no_procede",
          note: "fin de la demo",
        });
        // already_done / ticket_closed: something else resolved it meanwhile (the final check reads the status)
        const settled = ["already_done", "ticket_closed"].includes(conflictCode(r));
        check(r.ok || settled, `resolver ${t.number}: HTTP ${r.status} ${detail(r.body)}`, 13);
      });
    }
    const demoVisits = [...(S.more ?? []).map((v) => v.id), S.extra?.id, S.p1].filter(Boolean);
    for (const v of demoVisits) {
      await attempt(13, `cancelar la visita ${v}`, async () => {
        const r = await call("POST", `${MESA}/api/v1/visits/${v}/cancel`, { reason: "fin de la demo" });
        // visit_closed: already closed (the final check reads the status)
        check(
          r.ok || conflictCode(r) === "visit_closed",
          `cancelar la visita ${v}: HTTP ${r.status} ${detail(r.body)}`,
          13,
        );
      });
    }
    const all = await get(`${MESA}/api/v1/tickets?accountId=${acc}&limit=50`);
    for (const t of all)
      say(`${t.number} · ${t.channel} · ${t.kind} · ${prio(t.priority)} · ${t.status} · ${t.subject}`);
    const channels = [...new Set(all.map((t) => t.channel))];
    const numbers = all.map((t) => t.number);
    check(
      ["whatsapp", "monitor"].every((c) => channels.includes(c)),
      `una sola cola con tickets de WhatsApp y de Vijor NetOps (hay ${channels.join(", ")})`,
      13,
    );
    check(
      numbers.every((n) => TK.test(n ?? "")) && new Set(numbers).size === numbers.length,
      "una sola numeración TK-AAAA-NNNN, sin repetidos",
      13,
    );
    check(
      all.every((t) => t.status === "resuelto" || t.status === "cerrado"),
      "ningún ticket de la demo quedó abierto",
      13,
    );
    const recent = (await msgs("limit=500")).filter(
      (m) => Date.parse(m.at) >= Date.parse(t0) && isTicketTemplate(m.templateCode),
    );
    const missing = recent.filter((m) => !UUID.test(m.correlation?.ticketId ?? ""));
    const correlated = recent.length > 0 && missing.length === 0;
    check(
      correlated,
      `mensajes de la demo con correlation.ticketId: ${recent.length - missing.length}/${recent.length}` +
        `${missing.length ? ` (sin él: ${[...new Set(missing.map((m) => m.templateCode))].join(", ")})` : ""}`,
      13,
    );
    const visits = await Promise.all(
      [S.v1?.id, ...demoVisits].filter(Boolean).map((v) => get(`${MESA}/api/v1/visits/${v}`)),
    );
    const freed =
      visits.length > 0 &&
      visits.every((v) => (v.id === S.v1?.id ? v.status === "hecha" && !v.slot : v.status === "cancelada"));
    check(
      freed,
      "cupos de la demo liberados (la primera visita cerró antes de su horario, las demás canceladas)",
      13,
    );
    say(
      `una sola cola, una sola numeración (${channels.join(", ")}) · todos los mensajes de la demo llevan correlation.ticketId: ${correlated ? "sí" : "no"} · ` +
        `cupos de la demo ${freed ? "liberados" : "sin liberar"}`,
    );
    // End of the demo account (CONTRACT §12.1: repeated runs never consume public pre-sale capacity). Its contracts
    // are cancelled inside the 30-day guarantee, so the service ends at once and the account becomes cancelado: mesa's
    // automatic preventive runs (eligible from the next month on) leave the account alone and integraciones sends the
    // account to Vijor NetOps (simulated) as cancelado. Phase 8: there are no ERP agents, probes or backup checks left.
    const contracts =
      (await attempt(
        13,
        "leer los contratos de la cuenta",
        async () => (await get(`${CLIENTES}/api/v1/accounts/${acc}`)).contracts,
      )) ?? [];
    let cancelled = 0;
    for (const c of contracts.filter((x) => x.status !== "cancelado")) {
      const label = `cancelar el contrato ${c.number ?? c.id} (${c.kind})`;
      await attempt(13, label, async () => {
        const r = await call("POST", `${CLIENTES}/api/v1/contracts/${c.id}/cancel`, {
          reason: "fin de la demo",
        });
        // 409: already cancelled meanwhile (the account check below reads the result)
        check(r.ok || r.status === 409, `${label}: HTTP ${r.status} ${detail(r.body)}`, 13);
        if (r.ok) cancelled++;
      });
    }
    const closed = await waitFor(
      async () => (await get(`${CLIENTES}/api/v1/accounts/${acc}`)).status === "cancelado",
    );
    check(closed, "cuenta de la demo cancelada en clientes", 13);
    const netopsKnows = await waitFor(async () => (await netopsCustomer(acc)).body?.status === "cancelado", 60);
    check(netopsKnows, "Vijor NetOps (simulado) recibió la cuenta cancelada", 13);
    // a month without a quota row: mesa computes its plan from the contracts it knows (none in force any more)
    const later = nextPeriod(S.preventivePeriod ?? nextPeriod(periodOf(new Date())));
    const mesaKnows = await waitFor(async () => {
      const q = await get(`${MESA}/api/v1/accounts/${acc}/visit-quota?period=${later}`);
      return q.contractId === null && q.included === 0;
    });
    check(mesaKnows, `mesa ya no ve un contrato vigente en ${later} (sin visita preventiva automática)`, 13);
    say(
      `fin de la cuenta de la demo: ${cancelled} contratos cancelados ` +
        `(garantía de 30 días: el servicio termina hoy) · cuenta ${closed ? "cancelada" : "sin cancelar"}: ` +
        `${netopsKnows && mesaKnows ? "sin visitas preventivas después de la demo y NetOps la tiene cancelada" : "mesa o integraciones todavía no lo saben"}`,
    );
  },
);

/** CONTRACT §11: the steps whose checks prove each promise (all must pass in this run). */
const FLAG_PROOFS = [
  ["respuesta_remota_2h", [2, 4, 5]],
  ["en_sitio_siguiente_dia", [6, 7, 8]],
  ["visitas_incluidas", [7, 8]],
  ["soporte_whatsapp_ilimitado", [2, 3, 5, 13]],
  ["un_solo_responsable", [13]],
];
/** Phase 8 (ADR-0016, D11/D12): promises whose control is Vijor NetOps' — never switched ON by a demo. */
const NETOPS_FLAGS = [
  "monitoreo_antivirus",
  "respaldo_nube",
  "respaldo_probado_mensual",
  "internet_lo_resolvemos",
  "confidencialidad_bitacora",
  "usuario_adicional_automatico",
];

await runStep(
  14,
  "promesas del sitio: un flag se enciende solo si sus pasos pasaron en esta corrida — PUT /flags/:key (catalogo)",
  async () => {
    const before = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
    for (const [key, steps] of FLAG_PROOFS) {
      const failed = steps.filter((n) => !passed(n));
      const reason = failed.length > 0 ? `${failed.map((n) => `[${n}]`).join(" ")} falló` : null;
      if (!reason) {
        const r = await call("PUT", `${CATALOGO}/api/v1/flags/${key}`, { implemented: true });
        check(r.status === 200, `PUT /flags/${key} → ${r.status} ${r.ok ? "" : detail(r.body)}`, 14);
        say(`PUT /flags/${key} → ${r.status}`);
      } else if (before.get(key) === true) {
        const r = await call("PUT", `${CATALOGO}/api/v1/flags/${key}`, { implemented: false });
        check(r.status === 200, `PUT /flags/${key} {implemented: false} → ${r.status}`, 14);
        say(`${key}: se apaga (${reason}) → ${r.status}`);
      } else say(`${key}: se mantiene OFF: ${reason}`);
    }
    // Phase 8 (D12): internet_lo_resolvemos depends on Vijor NetOps (link monitoring, carrier claims, technical
    // notices). In the dev database an earlier run may have left it ON: switch it OFF (dev only; turning a flag OFF
    // never needs a lock). Outside dev the demo never writes it.
    if (before.get("internet_lo_resolvemos") === true) {
      if (intStatus.envName === "dev") {
        const r = await call("PUT", `${CATALOGO}/api/v1/flags/internet_lo_resolvemos`, { implemented: false });
        check(r.status === 200, `PUT /flags/internet_lo_resolvemos {implemented: false} → ${r.status}`, 14);
        say(`dev: internet_lo_resolvemos OFF (Fase 8) → ${r.status}`);
      } else say(`internet_lo_resolvemos está ON en ${intStatus.envName}: la demo no lo toca fuera de dev`);
    }
    const state = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
    check(
      NETOPS_FLAGS.every((k) => state.get(k) !== true), // a flag the catalogue does not hold yet cannot show either
      "las promesas que dependen de Vijor NetOps siguen apagadas",
      14,
    );
    say(`siguen apagados (dependen de Vijor NetOps): ${NETOPS_FLAGS.map((k) => `${k}=${state.get(k)}`).join(" ")}`);
    /** [page, text, plan card code?]: a card text must appear inside that plan's card (data-testid="plan-<code>"). */
    const expected = [];
    if (state.get("respuesta_remota_2h") && state.get("en_sitio_siguiente_dia")) {
      expected.push([
        "/soporte-ti",
        "Respuesta remota en 2 horas hábiles; atención en sitio al siguiente día hábil.",
      ]);
    }
    // every support plan card shows its own catalogue value (CONTRACT §12.1 amendment 2026-11-07: 1, 1, 2)
    const supportPlans = (await get(`${CATALOGO}/api/v1/plans`)).filter(
      (p) => p.type === "soporte" && p.visitsIncluded > 0,
    );
    if (state.get("visitas_incluidas")) {
      for (const p of supportPlans)
        expected.push(["/soporte-ti", `${p.visitsIncluded} visita(s) en sitio al mes incluida(s)`, p.code]);
    }
    if (state.get("un_solo_responsable"))
      expected.push(["/soporte-ti", 'data-testid="promise-un_solo_responsable"']);
    /** The text on the page or, for a card text, between that card's start and the next plan card. */
    const shows = (html, text, card) => {
      if (!card) return html.includes(text);
      const start = html.indexOf(`data-testid="plan-${card}"`);
      if (start < 0) return false;
      const next = html.indexOf('data-testid="plan-', start + 1);
      return html.slice(start, next < 0 ? undefined : next).includes(text);
    };
    const deadline = Date.now() + (2 * REVALIDATE_SECONDS + 30) * 1000;
    let missing = expected;
    for (;;) {
      const pages = new Map();
      for (const page of new Set(missing.map(([p]) => p))) {
        const html = await fetch(`${WEB}${page}`, { signal: AbortSignal.timeout(30_000) })
          .then((r) => r.text())
          .catch(() => "");
        pages.set(page, html);
      }
      missing = missing.filter(([p, text, card]) => !shows(pages.get(p) ?? "", text, card));
      if (missing.length === 0 || Date.now() + 10_000 > deadline) break;
      await sleep(10_000);
    }
    for (const [p, text, card] of missing)
      check(
        false,
        `${p} no muestra ${text}${card ? ` en el plan ${card}` : ""} (esperé ${2 * REVALIDATE_SECONDS + 30} s)`,
        14,
      );
    const shown = expected
      .filter((e) => !missing.includes(e))
      .map(
        ([p, text, card]) =>
          `${p}${card ? ` (${card})` : ""} "${text.replace(/^data-testid="(.*)"$/, "$1")}"`,
      );
    say(
      shown.length > 0
        ? `el sitio muestra: ${shown.join(" · ")}`
        : "el sitio no tiene promesas nuevas que mostrar",
    );
  },
);

step("fin", "dead letters de los servicios de la fase — VIJOR_DLQ");
let grown = [];
try {
  const dlqAfter = await dlqCounts(jsm);
  grown = DLQ_SUBJECTS.filter((s) => dlqAfter[s] > dlqBefore[s]);
  if (grown.length === 0) {
    const older = Object.values(dlqBefore).reduce((a, b) => a + b, 0);
    say(
      `DLQ sin mensajes nuevos de los servicios de la fase${older > 0 ? ` (${older} anteriores, solo informativo: ${fmtCounts(dlqBefore)})` : ""}`,
    );
  }
  for (const s of grown) {
    console.log(
      `   \x1b[31m✗ ${s}: ${dlqBefore[s]} → ${dlqAfter[s]} mensajes (revisa /tmp/${s.slice(4)}.log y "nats stream subjects VIJOR_DLQ")\x1b[0m`,
    );
  }
} catch (err) {
  grown = ["(sin lectura)"];
  console.log(
    `   \x1b[31m✗ no se pudo leer VIJOR_DLQ: ${err instanceof Error ? err.message : String(err)}\x1b[0m`,
  );
}
await nc.close().catch(() => undefined);
const verified = Array.from({ length: 14 }, (_, i) => i + 1).filter(passed).length;
if (failures.size > 0) {
  console.log("\nPasos con fallas:");
  for (const [n, labels] of [...failures.entries()].sort(([a], [b]) => a - b))
    for (const label of labels) console.log(`   [${n}] ${label}`);
}
console.log(`\nFase 3: ${verified}/14 pasos verificados${grown.length > 0 ? " · la DLQ creció" : ""}.\n`);
process.exit(verified === 14 && grown.length === 0 ? 0 : 1);
