#!/usr/bin/env node
// Guided demo of Phase 8 — ERP puro (ADR-0016, CONTRACT §14): the technical monitoring left the ERP for Vijor NetOps.
// It proves that the monitoring service is gone (repo, events, NATS, Postgres, retired templates), that integraciones
// sends customers to NetOps (simulated client: nothing leaves the ERP), that the signed webhook is safe (bad and stale
// signatures, unknown types, duplicates, invalid payloads), that NetOps notices become tickets of the single queue and
// are noted / resolved by NetOps, that a link outage and its carrier claim stay in NetOps (no ERP notice, nothing for
// billing), that a non-active account gets nothing, that NetOps' monthly usage becomes counted users (device count,
// billing unchanged), that remote sessions reach the access log, that the NetOps-dependent flags stay locked unless
// NetOps reports the control (verbatim copy of the ERP's netopsLock / reportLock), and that the monthly report is
// commercial with a link to the NetOps technical report. No flag is ever switched (D11).
// Needs: stack up (core + auth + pdf); catalogo 3010, ventas 3011, clientes 3012, mesa 3013, integraciones 3014
// (NETOPS_MODE=simulated, ENV_NAME=dev), notificaciones 3015, facturacion 3016, contabilidad 3017, mercadeo 3018 and
// reportes 3019 with AUTH_DISABLED=true (dev), every mode simulated; the retirement of the monitoring service already
// run (infra/deploy/retire-monitoreo.sh --dev). apps/portal and apps/tecnico stay stopped (RAM).
// Exit code: 0 = 14/14 steps verified and no new dead letters; 1 = a check failed or VIJOR_DLQ grew; 2 = a
// precondition of step [0] failed (nothing was created).
// Other modes (exit 0/1):
//   node tools/demo/phase8.mjs --self-check-locks   no services: the lock copies below (and the lock texts of
//                                                     demo:phase5) equal apps/erp/src/lib/flags.ts (gate A)
//   node tools/demo/phase8.mjs --check-flag-locks   services up: no flag is ON while its netopsLock or reportLock
//                                                     (verbatim copies) is closed (gate B, golden rule)
// This file names the retired stream and database on purpose (step 1 proves they are gone); the static
// "monitoreo leftovers" check of the gate excludes it.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const CLIENTES = process.env.CLIENTES_URL ?? "http://localhost:3012";
const MESA = process.env.MESA_URL ?? "http://localhost:3013";
const INTEGRACIONES = process.env.INTEGRACIONES_URL ?? "http://localhost:3014";
const NOTIF = process.env.NOTIFICACIONES_URL ?? "http://localhost:3015";
const FACT = process.env.FACTURACION_URL ?? "http://localhost:3016";
const CONTA = process.env.CONTABILIDAD_URL ?? "http://localhost:3017";
const MERC = process.env.MERCADEO_URL ?? "http://localhost:3018";
const REPORTES = process.env.REPORTES_URL ?? "http://localhost:3019";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
const AUTH = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};
const USER_AGENT = "VijorDemoP8/1.0 (pnpm demo:phase8)";
const HOLD_PREFIX = "TEST DEMO8 ";
const TOTAL_STEPS = 14;

// ── verbatim copy of apps/erp/src/lib/flags.ts (CONTRACT §6.12) — checked by --self-check-locks ─────────────────
const DEV_ENVS = ["dev", "test"];
const NETOPS_FLAG_CONTROLS = {
  monitoreo_antivirus: ["endpoint.antivirus"],
  respaldo_nube: ["backup.cloud"],
  respaldo_probado_mensual: ["backup.cloud", "backup.restore_test"],
  internet_lo_resolvemos: ["link.monitoring", "link.carrier_claims", "customer.notices"],
  confidencialidad_bitacora: ["audit.remote_access"],
  usuario_adicional_automatico: ["usage.monthly_count"],
};
const NETOPS_UNAVAILABLE = "Integración con Vijor NetOps no disponible";
const LOCK_NETOPS_SIMULATED = "Requiere Vijor NetOps conectado: la integración está en modo simulado";
const LOCK_NETOPS_STALE = "Vijor NetOps no reporta sus controles desde hace más de 24 horas";
const LOCK_NETOPS_CONTROL = "Requiere en Vijor NetOps el control activo";
const LOCK_NETOPS_SITES = "Hay sedes con Conecta sin monitoreo en Vijor NetOps";
const LOCK_NETOPS_BILLING = "Requiere el cobro de usuarios contados activado en facturación";
const NETOPS_CONTROL_LABEL = {
  "endpoint.antivirus": "Monitoreo de antivirus en los equipos",
  "backup.cloud": "Respaldos en la nube vigilados",
  "backup.restore_test": "Prueba mensual de restauración",
  "link.monitoring": "Monitoreo de los enlaces",
  "link.carrier_claims": "Reclamo al operador",
  "customer.notices": "Avisos técnicos al cliente",
  "audit.remote_access": "Bitácora de accesos remotos",
  "usage.monthly_count": "Conteo mensual de usuarios",
  "report.technical_monthly": "Informe técnico mensual",
};
const REPORT_TECHNICAL_CONTROL = "report.technical_monthly";
const REPORTES_UNAVAILABLE = "Reportes no disponible";
const LOCK_REPORTE = "Requiere WhatsApp, correo e informe técnico de Vijor NetOps reales";
const LOCK_REPORTE_OFF = "Reportes apagados o sin almacenamiento";
const REPORT_FLAGS = ["reporte_mensual"];

function netopsLock(flag, s, billing) {
  const required = NETOPS_FLAG_CONTROLS[flag];
  if (!required) return null;
  if (!s) return NETOPS_UNAVAILABLE;
  const dev = DEV_ENVS.includes(s.envName);
  if (!dev && s.mode !== "real") return LOCK_NETOPS_SIMULATED;
  if (s.stale) return LOCK_NETOPS_STALE;
  const byKey = new Map(s.controls.map((c) => [c.key, c]));
  const failing = required.filter((k) => {
    const c = byKey.get(k);
    return !c || !c.active || (!dev && !c.real);
  });
  if (failing.length > 0) {
    return `${LOCK_NETOPS_CONTROL}: ${failing.map((k) => byKey.get(k)?.label || NETOPS_CONTROL_LABEL[k] || k).join(", ")}`;
  }
  if (flag === "internet_lo_resolvemos" && s.unmonitoredInternetSites > 0) return LOCK_NETOPS_SITES;
  if (flag === "usuario_adicional_automatico" && billing?.countedUsersBilling !== true) return LOCK_NETOPS_BILLING;
  return null;
}
function reportLock(flag, s) {
  if (!REPORT_FLAGS.includes(flag)) return null;
  if (!s.reportes || !s.notificaciones || !s.netops) return REPORTES_UNAVAILABLE;
  if (DEV_ENVS.includes(s.reportes.envName)) return null;
  if (!s.reportes.reportsEnabled || !(s.reportes.storageOk && s.reportes.gotenbergOk)) return LOCK_REPORTE_OFF;
  const technical = s.netops.controls.find((c) => c.key === REPORT_TECHNICAL_CONTROL);
  const real =
    s.notificaciones.whatsappMode === "real" &&
    s.notificaciones.emailMode === "real" &&
    s.netops.mode === "real" &&
    !s.netops.stale &&
    technical?.active === true &&
    technical.real === true;
  return real ? null : LOCK_REPORTE;
}
const NETOPS_FLAGS = Object.keys(NETOPS_FLAG_CONTROLS);
const ALL_CONTROL_KEYS = Object.keys(NETOPS_CONTROL_LABEL);

// ── helpers (as in phase5.mjs) ──────────────────────────────────────────────────────────────────────────────────
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const say = (msg) => console.log(`   ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36);

async function call(method, url, body, extraHeaders = {}) {
  const headers = { ...AUTH, ...extraHeaders };
  const init = { method, headers, signal: AbortSignal.timeout(60_000) };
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
const detail = (b) => {
  if (b && typeof b === "object") {
    return (
      [b.errors?.[0]?.code ?? b.error, b.errors?.[0]?.message ?? b.detail ?? b.message ?? b.reason].filter(Boolean).join(" ") ||
      JSON.stringify(b).slice(0, 200)
    );
  }
  return String(b ?? "").slice(0, 200);
};
const json = async (url, init = {}) => {
  const method = init.method ?? "GET";
  const r = await call(method, url, init.body, init.headers);
  if (!r.ok) throw new Error(`${method} ${url.replace(/\?.*$/, "")} → ${r.status} ${detail(r.body)}`);
  return r.body;
};
const get = (url, headers) => json(url, { headers });
const post = (url, body, headers) => json(url, { method: "POST", body, headers });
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
function check(cond, label, n) {
  if (!cond) {
    failures.set(n, [...(failures.get(n) ?? []), label]);
    console.log(`   \x1b[31m✗ ${label}\x1b[0m`);
  } else console.log(`   \x1b[32m✔\x1b[0m ${label}`);
  return Boolean(cond);
}
const passed = (n) => ran.has(n) && !failures.has(n);
class Skip extends Error {}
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
    check(false, err instanceof Skip ? `omitido: falta ${err.message}` : `error: ${err instanceof Error ? err.message : String(err)}`, n);
  }
}
async function attempt(n, label, fn) {
  try {
    return await fn();
  } catch (err) {
    check(false, `${label}: ${err instanceof Error ? err.message : String(err)}`, n);
    return undefined;
  }
}
const listOf = (b) => (Array.isArray(b) ? b : (b?.items ?? b?.data ?? []));
const firstLine = (s) => {
  const line = String(s ?? "").split("\n")[0];
  return line.length > 130 ? `${line.slice(0, 130)}…` : line;
};
const H = 60 * 60 * 1000;
const PA = 5 * H;
const ms = (t) => (t instanceof Date ? t.getTime() : typeof t === "number" ? t : Date.parse(t));
const iso = (t) => new Date(ms(t)).toISOString();
const isoDatePa = (t) => new Date(ms(t) - PA).toISOString().slice(0, 10);
const periodOf = (t) => isoDatePa(t).slice(0, 7);
const periodStart = (p) => Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1, 1, 5);
const addPeriods = (p, k) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1 + k, 1)).toISOString().slice(0, 7);

const devUser = (u) => ({ "x-vijor-dev-user": Buffer.from(JSON.stringify(u), "utf8").toString("base64url") });
const asCustomer = (X) => devUser({ sub: `demo-${X.accountId.slice(-8)}`, name: `Ana Demo ${X.tag}`, email: X.email, roles: ["cliente"], accountId: X.accountId, clientId: "portal" });
const portal = (base, path, X) => call("GET", `${base}/api/v1/portal${path}`, undefined, { ...asCustomer(X), "user-agent": USER_AGENT });

const msgs = (query) => get(`${NOTIF}/api/v1/messages?${query}`);
const outbox = (base, subject) => get(`${base}/api/v1/dev/outbox?subject=${encodeURIComponent(subject)}&limit=200`);
const outboxRows = async (base, subject, pred = () => true) => listOf(await outbox(base, subject)).filter((r) => pred(r.payload ?? {}));
/** One simulated Vijor NetOps delivery (integraciones signs it with NETOPS_WEBHOOK_SECRET; same ingest as the webhook). */
const netops = (path, body) => call("POST", `${INTEGRACIONES}/api/v1/dev/netops/${path}`, body);
const netopsCustomer = (accountId) => get(`${INTEGRACIONES}/api/v1/dev/netops/customers/${accountId}`);
const controls = () => get(`${INTEGRACIONES}/api/v1/controls`);
const ticket = (id) => get(`${MESA}/api/v1/tickets/${id}`);
const ticketsByRef = async (accountId, externalId) =>
  listOf(await get(`${MESA}/api/v1/tickets?accountId=${accountId}&externalRef=${encodeURIComponent(`netops:${externalId}`)}&limit=50`));
const flagsSnapshot = async () => new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, { implemented: f.implemented, module: f.module }]));
/** Read-only SQL in the dev Postgres container (docker compose of the repo); stdout lines. */
function psql(db, sql) {
  // the admin role is the container's POSTGRES_USER (PG_ADMIN_USER, default vijor_admin), never a fixed "postgres"
  const r = spawnSync("docker", ["compose", "exec", "-T", "postgres", "sh", "-c", 'psql -U "$POSTGRES_USER" -d "$1" -Atc "$2"', "sh", db, sql], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) throw new Error(`psql ${db}: ${String(r.stderr ?? "").trim().split("\n").pop()}`);
  return String(r.stdout ?? "").trim().split("\n").filter(Boolean);
}

/** Dead letters per service (kit subject dlq.<SERVICE_NAME>); dlq.monitoreo is historical (the retire script purged it). */
const DLQ_SUBJECTS = [
  "dlq.catalogo", "dlq.ventas", "dlq.clientes", "dlq.mesa", "dlq.integraciones", "dlq.notificaciones",
  "dlq.facturacion", "dlq.reportes", "dlq.contabilidad", "dlq.mercadeo", "dlq.monitoreo",
];
async function dlqCounts(jsm) {
  const info = await jsm.streams.info("VIJOR_DLQ", { subjects_filter: "dlq.>" });
  const subjects = info.state.subjects ?? {};
  return Object.fromEntries(DLQ_SUBJECTS.map((s) => [s, subjects[s] ?? 0]));
}
const fmtCounts = (c) => Object.entries(c).map(([s, n]) => `${s.slice(4)}=${n}`).join(" ");

/** The statuses the two locks read (null = the call failed), as the ERP catalogue page reads them. */
async function lockStatuses() {
  const safe = (p) => p.catch(() => null);
  const [ctl, fact, rep, notif] = await Promise.all([
    safe(controls()),
    safe(get(`${FACT}/api/v1/status`)),
    safe(get(`${REPORTES}/api/v1/status`)),
    safe(get(`${NOTIF}/api/v1/status`)),
  ]);
  return { controls: ctl, billing: fact ? { countedUsersBilling: fact.countedUsersBilling === true } : null, reportes: rep, notificaciones: notif };
}
/** Flags ON whose NetOps or report lock (verbatim copies) is closed — must be empty (golden rule, m1). */
async function closedLocksOn() {
  const flags = await get(`${CATALOGO}/api/v1/flags`);
  const s = await lockStatuses();
  return flags
    .filter((f) => f.implemented === true)
    .map((f) => [f.key, netopsLock(f.key, s.controls, s.billing) ?? reportLock(f.key, { reportes: s.reportes, notificaciones: s.notificaciones, netops: s.controls })])
    .filter(([, lock]) => lock);
}

// ── --self-check-locks: the copies above (and demo:phase5's lock texts) equal apps/erp/src/lib/flags.ts ─────────
function selfCheckLocks() {
  const src = readFileSync(join(ROOT, "apps/erp/src/lib/flags.ts"), "utf8");
  const problems = [];
  const constOf = (name) => new RegExp(`export const ${name}\\s*=\\s*"([^"]*)"`).exec(src)?.[1];
  const objectOf = (name) => {
    const m = new RegExp(`export const ${name}[^=]*=\\s*(\\{[\\s\\S]*?\\n\\});`).exec(src);
    // the literal is plain data (string keys, string / string-array values): evaluated in an empty scope
    return m ? new Function(`return (${m[1]});`)() : undefined;
  };
  const texts = {
    NETOPS_UNAVAILABLE, LOCK_NETOPS_SIMULATED, LOCK_NETOPS_STALE, LOCK_NETOPS_CONTROL, LOCK_NETOPS_SITES, LOCK_NETOPS_BILLING,
    REPORT_TECHNICAL_CONTROL, REPORTES_UNAVAILABLE, LOCK_REPORTE, LOCK_REPORTE_OFF,
  };
  for (const [name, mine] of Object.entries(texts)) {
    const theirs = constOf(name);
    if (theirs !== mine) problems.push(`${name}: flags.ts "${theirs ?? "(no está)"}" ≠ demo "${mine}"`);
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const controlsTs = objectOf("NETOPS_FLAG_CONTROLS");
  if (!same(controlsTs, NETOPS_FLAG_CONTROLS)) problems.push(`NETOPS_FLAG_CONTROLS: flags.ts ${JSON.stringify(controlsTs)} ≠ demo`);
  const labelsTs = objectOf("NETOPS_CONTROL_LABEL");
  if (!same(labelsTs, NETOPS_CONTROL_LABEL)) problems.push(`NETOPS_CONTROL_LABEL: flags.ts ${JSON.stringify(labelsTs)} ≠ demo`);
  if (!/const DEV_ENVS[^=]*=\s*\["dev", "test"\]/.test(src)) problems.push("DEV_ENVS de flags.ts ya no es [dev, test]");
  // demo:phase5 step 12 copies two of these texts (LOCK_REPORTE and the NetOps lock of confidencialidad_bitacora)
  const p5 = readFileSync(join(ROOT, "tools/demo/phase5.mjs"), "utf8");
  if (!p5.includes(`const REPORT_LOCK_OUTSIDE_DEV = "${LOCK_REPORTE}"`)) problems.push("demo:phase5 REPORT_LOCK_OUTSIDE_DEV ≠ LOCK_REPORTE");
  if (!p5.includes(`["confidencialidad_bitacora", "${LOCK_NETOPS_SIMULATED}"]`)) problems.push("demo:phase5 confidencialidad_bitacora ≠ LOCK_NETOPS_SIMULATED");
  // demos 3, A1 and 4 assert the same six NetOps flags OFF
  for (const f of ["tools/demo/phase3.mjs", "tools/demo/amendment-a1.mjs"]) {
    const t = readFileSync(join(ROOT, f), "utf8");
    const missing = NETOPS_FLAGS.filter((k) => !t.includes(`"${k}"`));
    if (missing.length) problems.push(`${f} no nombra ${missing.join(", ")}`);
  }
  for (const p of problems) console.log(`✗ ${p}`);
  console.log(problems.length === 0 ? `ok: candados de Vijor NetOps y del reporte iguales a apps/erp/src/lib/flags.ts (${Object.keys(texts).length} textos, ${NETOPS_FLAGS.length} flags, ${ALL_CONTROL_KEYS.length} controles)` : `${problems.length} diferencias`);
  return problems.length === 0;
}

if (process.argv.includes("--self-check-locks")) process.exit(selfCheckLocks() ? 0 : 1);
if (process.argv.includes("--check-flag-locks")) {
  try {
    const bad = await closedLocksOn();
    for (const [k, lock] of bad) console.log(`✗ ${k} está ON con el candado cerrado: "${lock}"`);
    console.log(bad.length === 0 ? "ok: ningún flag encendido tiene su candado de Vijor NetOps o del reporte cerrado" : `${bad.length} flags ON con candado cerrado`);
    process.exit(bad.length === 0 ? 0 : 1);
  } catch (err) {
    console.log(`✗ no se pudo comprobar: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

const { connect } = await import("nats");

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const T0 = Date.now();
const P0 = periodOf(T0);
const P1 = addPeriods(P0, 1);
/** Day 1 of the next month at 08:00 Panamá: when the report of P0 is due. */
const DUE_P0 = periodStart(P1) + 8 * H;
const phoneA = "6" + String(T0).slice(-7);
const phoneB = "6" + String(T0 + 11).slice(-7);
const S = { tickets: [] };
const A = { tag: "A", company: `${HOLD_PREFIX}Ferretería ${stamp}, S.A.`, phone: phoneA, email: `demo8a+${stamp}@vijor.test`, plan: "negocio", users: 10, sites: ["Sede principal", "Sucursal Costa del Este"] };
const B = { tag: "B", company: `${HOLD_PREFIX}Clínica ${stamp}, S.A.`, phone: phoneB, email: `demo8b+${stamp}@vijor.test`, plan: "basico", users: 5, sites: [] };
const SIGNER = {
  signerName: "Ana Pérez",
  signerIdType: "cedula",
  signerIdNumber: "8-123-4567",
  signerRole: "Gerente general",
  accepted: true,
  authorityDeclared: true,
  remoteAccessAuthorized: true,
};

console.log("\nDemo de la Fase 8: ERP puro — la operación técnica vive en Vijor NetOps");
console.log(
  "Requisitos: stack arriba (core + auth + pdf); los diez servicios con AUTH_DISABLED=true y ENV_NAME=dev, integraciones con\n" +
    "NETOPS_MODE=simulated, todos los modos simulados; el retiro del monitoreo ya corrido (infra/deploy/retire-monitoreo.sh --dev).\n" +
    "El portal y la app de técnicos quedan apagados (RAM).",
);
console.log(`Corrida ${stamp} · inicio ${new Date(T0).toISOString()} · mes ${P0}`);

step(0, "Servicios listos, integraciones simulado, fotos de flags y DLQ — /health/ready ×10 · /status · /flags · VIJOR_DLQ");
ran.add(0);
let nc;
let jsm;
let dlqBefore;
const abort = async (msg) => {
  console.log(`   \x1b[31m✗ ${msg}\x1b[0m\n   (la demo se detiene antes de crear datos)\n`);
  if (nc) await nc.close().catch(() => undefined);
  process.exit(2);
};
const SERVICES = [
  ["catalogo", CATALOGO], ["ventas", VENTAS], ["clientes", CLIENTES], ["mesa", MESA], ["integraciones", INTEGRACIONES],
  ["notificaciones", NOTIF], ["facturacion", FACT], ["contabilidad", CONTA], ["mercadeo", MERC], ["reportes", REPORTES],
];
{
  const notReady = [];
  for (const [name, base] of SERVICES) {
    const r = await call("GET", `${base}/health/ready`).catch(() => ({ status: 0 }));
    if (r.status !== 200) notReady.push(`${name} (${r.status || "sin respuesta"})`);
  }
  if (notReady.length > 0) await abort(`servicios sin /health/ready: ${notReady.join(", ")}`);
}
let intStatus, notifStatus, factStatus, repStatus;
try {
  [intStatus, notifStatus, factStatus, repStatus] = await Promise.all([
    get(`${INTEGRACIONES}/api/v1/status`),
    get(`${NOTIF}/api/v1/status`),
    get(`${FACT}/api/v1/status`),
    get(`${REPORTES}/api/v1/status`),
  ]);
} catch (err) {
  await abort(`no se pudo leer /status: ${err instanceof Error ? err.message : String(err)}`);
}
// :3014 must be integraciones (its /status has deliveries and customers), never a leftover of the old service
if (!intStatus || typeof intStatus.deliveries !== "object" || typeof intStatus.customers !== "object") {
  await abort("el puerto 3014 no responde como integraciones (/status sin deliveries ni customers)");
}
if (intStatus.mode !== "simulated" || intStatus.envName !== "dev" || intStatus.devTools !== true) {
  await abort(`integraciones debe estar en dev con NETOPS_MODE=simulated (envName=${intStatus.envName}, mode=${intStatus.mode}, devTools=${intStatus.devTools})`);
}
if (notifStatus.whatsappMode !== "simulated" || notifStatus.emailMode !== "simulated") {
  await abort(`notificaciones no está en modo simulado (whatsapp=${notifStatus.whatsappMode}, email=${notifStatus.emailMode})`);
}
if (factStatus.envName !== "dev" || factStatus.paymentsMode !== "simulated" || factStatus.pacMode !== "simulated") {
  await abort(`facturacion debe estar en dev y simulado (envName=${factStatus.envName}, pagos ${factStatus.paymentsMode}, PAC ${factStatus.pacMode})`);
}
if (repStatus.envName !== "dev" || repStatus.storageOk !== true || repStatus.gotenbergOk !== true || repStatus.reportsEnabled !== true) {
  await abort(`reportes debe estar en dev con almacenamiento, Gotenberg y REPORTS_ENABLED (envName=${repStatus.envName})`);
}
try {
  nc = await connect({ servers: NATS_URL, name: "demo-phase8" });
  jsm = await nc.jetstreamManager();
  dlqBefore = await dlqCounts(jsm);
} catch (err) {
  await abort(`NATS ${NATS_URL}: ${err instanceof Error ? err.message : String(err)}`);
}
try {
  S.flagsBefore = await flagsSnapshot();
  const held = await post(`${FACT}/api/v1/dev/billing/hold`, { on: true, companyPrefix: HOLD_PREFIX });
  if (!(held.companyPrefixes ?? []).includes(HOLD_PREFIX)) await abort(`facturacion no registró la retención "${HOLD_PREFIX}"`);
  const rep = await post(`${REPORTES}/api/v1/dev/reports/hold`, { prefix: HOLD_PREFIX });
  if (!(rep.holds?.prefixes ?? []).includes(HOLD_PREFIX)) await abort(`reportes no registró la retención "${HOLD_PREFIX}"`);
} catch (err) {
  await abort(`no se pudo tomar la foto de flags o retener "${HOLD_PREFIX}": ${err instanceof Error ? err.message : String(err)}`);
}
say(`integraciones ${intStatus.envName}/${intStatus.mode} (simulador ${intStatus.devTools ? "sí" : "no"}) · entregas pendientes ${intStatus.deliveries?.pendiente ?? "?"} · clientes ${intStatus.customers?.total ?? "?"}`);
say(`flags: ${S.flagsBefore.size} (encendidos ${[...S.flagsBefore.values()].filter((f) => f.implemented).length}) · DLQ previa: ${fmtCounts(dlqBefore)}`);

/** quote → accept → OTP → sign (Phase-5 helper); fills the account and its sites. */
async function signUp(X) {
  const lead = await post(`${VENTAS}/api/v1/leads/manual`, { name: `Ana Demo ${X.tag} ${stamp}`, company: X.company, phone: X.phone, email: X.email, need: X.sites.length ? "combo" : "soporte", users: X.users });
  const quote = await post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, { supportPlanCode: X.plan, users: X.users, ...(X.sites.length ? { internetSites: X.sites } : {}) });
  const sent = await post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
  const accepted = await post(`${VENTAS}/api/v1/quotes/${quote.id}/public/accept?token=${sent.token}`, {
    company: X.company,
    ruc: `155${stamp}${X.tag === "A" ? 1 : 2}-1-2020`,
    dv: "45",
    legalRepresentative: "Ana Pérez",
    billingEmail: X.email,
    whatsapp: X.phone,
    securityContactEmail: "seguridad@demo.test",
    sites: (X.sites.length ? X.sites : ["Sede principal"]).map((name, i) => ({ name, address: `Calle ${50 + i}, Panamá` })),
    consent: true,
    turnstileToken: "demo",
  });
  const tok = accepted.contractToken;
  await post(`${VENTAS}/api/v1/contracts/${accepted.contractId}/public/otp?token=${tok}`, { channel: "whatsapp" });
  const otp = await waitFor(async () => listOf(await msgs("templateCode=firma_otp&limit=50")).find((m) => m.correlation?.contractId === accepted.contractId));
  const code = need(/\b(\d{6})\b/.exec(otp?.body ?? "")?.[1], `el código de firma de ${X.tag}`);
  await post(`${VENTAS}/api/v1/contracts/${accepted.contractId}/public/sign?token=${tok}`, { code, ...SIGNER }, { "user-agent": USER_AGENT });
  const acc = need(await waitFor(async () => listOf(await get(`${CLIENTES}/api/v1/accounts`)).find((a) => a.company === X.company), 45), `la cuenta ${X.tag} en clientes`);
  const full = await get(`${CLIENTES}/api/v1/accounts/${acc.id}`);
  Object.assign(X, { accountId: acc.id, full, siteIds: Object.fromEntries((full.sites ?? []).map((s) => [s.name, s.id])) });
  return X;
}

await runStep(1, "Retiro del monitoreo — sin servicio, sin eventos monitoreo.*, sin stream, durables ni base de datos; plantillas retiradas", async () => {
  check(!existsSync(join(ROOT, "services/monitoreo")), "el repositorio no tiene services/monitoreo", 1);
  const eventsDist = join(ROOT, "packages/events/dist/index.js");
  if (check(existsSync(eventsDist), "packages/events compilado", 1)) {
    const ev = await import(pathToFileURL(eventsDist).href);
    const types = ev.ALL_EVENTS.map((e) => e.type ?? e.subject ?? "");
    check(ev.ALL_EVENTS.length === 74, `ALL_EVENTS = 74 (es ${ev.ALL_EVENTS.length})`, 1);
    check(types.every((t) => !String(t).startsWith("monitoreo.")), "ningún evento monitoreo.*", 1);
    check(types.filter((t) => String(t).startsWith("integraciones.")).length === 6, "6 eventos integraciones.*", 1);
  }
  const stream = await jsm.streams.info("VIJOR_MONITOREO").then(() => true).catch(() => false);
  check(!stream, "NATS sin el stream VIJOR_MONITOREO", 1);
  const consumers = [];
  for await (const page of jsm.consumers.list("VIJOR_CLIENTES")) consumers.push(...(Array.isArray(page) ? page : [page]));
  const names = consumers.map((c) => c.name ?? c.config?.durable_name);
  check(!names.includes("monitoreo-on-clientes"), "VIJOR_CLIENTES sin el durable monitoreo-on-clientes", 1);
  check(names.includes("integraciones-on-clientes"), "VIJOR_CLIENTES con el durable integraciones-on-clientes", 1);
  const intStream = await jsm.streams.info("VIJOR_INTEGRACIONES").then((i) => i.config.name).catch(() => null);
  check(intStream === "VIJOR_INTEGRACIONES", "NATS con el stream VIJOR_INTEGRACIONES", 1);
  const dbs = await attempt(1, "listar las bases de datos", () => psql("postgres", "select datname from pg_database"));
  if (dbs) {
    check(!dbs.includes("vijor_monitoreo"), "Postgres sin la base vijor_monitoreo", 1);
    check(dbs.includes("vijor_integraciones"), "Postgres con la base vijor_integraciones", 1);
  }
  const RETIRED = ["enlace_caido", "enlace_recuperado", "enlace_recuperado_credito", "reclamo_operador", "reclamo_operador_credito", "monitoreo_sin_control", "monitoreo_control_restablecido"];
  const rows = await attempt(1, "leer las plantillas de notificaciones", () =>
    psql("vijor_notificaciones", `select code || '|' || channel || '|' || active || '|' || version from templates where code in (${RETIRED.map((c) => `'${c}'`).join(",")}) order by code, channel`),
  );
  if (rows) {
    const inactive = rows.filter((r) => r.split("|")[2] === "f");
    // an upgraded database keeps the 9 rows inactive; a fresh one never had them (retireTemplates creates none)
    if (rows.length === 0) say("plantillas técnicas: ninguna fila (base nueva): nada que retirar");
    else check(rows.length === 9 && inactive.length === 9, `9 plantillas técnicas retiradas (active=false): ${inactive.length}/${rows.length}`, 1);
    say(`plantillas retiradas: ${rows.map((r) => r.split("|").slice(0, 2).join("/") + " v" + r.split("|")[3]).join(" · ")}`);
  }
});

await runStep(2, "Cliente nuevo → Vijor NetOps (simulado) — firma de A (soporte + Conecta en 2 sedes) y B (solo soporte) → integraciones", async () => {
  await signUp(A);
  await signUp(B);
  const body = need(
    await waitFor(async () => {
      const c = await netopsCustomer(A.accountId);
      return c.body?.status === "activo" && (c.body?.sites ?? []).length === 2 ? c : undefined;
    }, 60),
    "el cliente A en el NetOps simulado",
  );
  const c = body.body;
  check(c.externalId === A.accountId && c.services?.support === true && c.services?.conecta === true, `services {support, conecta} (es ${JSON.stringify(c.services)})`, 2);
  check(c.sites.every((s) => s.conecta === true && A.sites.includes(s.name)), `2 sedes con Conecta: ${c.sites.map((s) => `${s.name}=${s.conecta}`).join(", ")}`, 2);
  check((c.noticeContacts ?? []).length >= 1 && String(c.noticeContacts[0].phone ?? "").includes(A.phone), "contactos de aviso: el WhatsApp de la cuenta primero", 2);
  const allowed = new Set(["name", "role", "phone", "email"]);
  check((c.noticeContacts ?? []).every((x) => Object.keys(x).every((k) => allowed.has(k))), "contactos de aviso solo con nombre, rol, teléfono y correo (Ley 81)", 2);
  const bOk = await waitFor(async () => ((await netopsCustomer(B.accountId)).body?.services?.conecta === false ? true : undefined), 30);
  check(bOk, "B enviado como solo soporte (conecta false)", 2);
  const puts = body.puts;
  await post(`${CLIENTES}/api/v1/admin/republish`);
  await sleep(8000);
  const again = await netopsCustomer(A.accountId);
  check(again.puts === puts && again.hash === body.hash, `republicar clientes no vuelve a enviar A (PUTs ${puts} → ${again.puts}, mismo hash)`, 2);
  say(`A …${A.accountId.slice(-8)}: ${c.status}, sedes ${c.sites.map((s) => s.name).join(" y ")}, ${c.noticeContacts.length} contacto(s) de aviso · B …${B.accountId.slice(-8)} solo soporte`);
});

await runStep(3, "Seguridad del webhook — firma mala 401, firma vieja 401, tipo desconocido ignorado, entrega repetida, carga inválida 422", async () => {
  const bad = await netops("bad-signature", { type: "usage.monthly", data: {} });
  check(bad.status === 401 && bad.body?.error === "firma_invalida", `firma con otro secreto → 401 firma_invalida (HTTP ${bad.status} ${detail(bad.body)})`, 3);
  const old = await netops("webhook", { type: "monitoring.status", data: { sources: [], unmonitoredSites: [] }, ageSec: 400 });
  check(old.status === 401 && old.body?.reason === "vencida", `firma de hace 400 s → 401 vencida (HTTP ${old.status} ${detail(old.body)})`, 3);
  const deliveryId = `demo8-${stamp}-desconocido`;
  const unk = await netops("webhook", { type: "device.rebooted", data: { id: "x" }, deliveryId });
  check(unk.status === 200 && unk.body?.status === "ignorado", `tipo desconocido → 200 ignorado (${unk.body?.status ?? detail(unk.body)})`, 3);
  const dup = await netops("webhook", { type: "device.rebooted", data: { id: "x" }, deliveryId });
  check(dup.status === 200 && dup.body?.status === "duplicado" && dup.body?.stored === "ignorado", `la misma X-NetOps-Delivery otra vez → duplicado (guardado ${dup.body?.stored ?? "—"})`, 3);
  const badId = `demo8-${stamp}-invalido`;
  const inv = await netops("webhook", { type: "ticket.requested", data: { id: "sin-cliente", kind: "device_alert" }, deliveryId: badId });
  check(inv.status === 422 && inv.body?.error === "payload_invalido", `carga inválida → 422 payload_invalido (HTTP ${inv.status})`, 3);
  const inv2 = await netops("webhook", { type: "ticket.requested", data: { id: "sin-cliente", kind: "device_alert" }, deliveryId: badId });
  check(inv2.status === 422 && inv2.body?.duplicado === true, `repetida → 422 otra vez con duplicado: true (HTTP ${inv2.status})`, 3);
  const rows = listOf(await get(`${INTEGRACIONES}/api/v1/deliveries?limit=50`));
  check(rows.some((r) => r.deliveryId === badId && r.status === "rechazado"), "la entrega inválida quedó guardada como rechazado (para diagnóstico)", 3);
  say(`401 ${bad.body?.reason ?? "—"} · 401 ${old.body?.reason ?? "—"} · ${unk.body?.status} · ${dup.body?.status} · 422 ${inv.body?.issues?.[0] ?? ""}`);
});

await runStep(4, "Aviso técnico → ticket — NetOps pide atención (device_alert, crítico) → mesa canal monitor, alerta técnica, prioridad alta", async () => {
  need(A.accountId, "la cuenta A (paso 2)");
  const r = await netops("tickets", { accountId: A.accountId, kind: "device_alert", severity: "critical", title: "SRV-ARCHIVOS dejó de reportar" });
  check(r.status === 200 && r.body?.status === "procesado", `ticket.requested procesado (${r.body?.status ?? detail(r.body)})`, 4);
  S.t1 = { id: need(r.body?.ticketId, "el ticketId pre-asignado"), ext: r.body.externalId };
  S.tickets.push(S.t1.id);
  const t = need(await waitFor(() => ticket(S.t1.id)), "el ticket en mesa");
  check(t.channel === "monitor" && t.kind === "alerta_rmm" && t.priority === "alta", `monitor · alerta_rmm · alta (es ${t.channel} · ${t.kind} · ${t.priority})`, 4);
  check(t.externalRef === `netops:${S.t1.ext}`, `external_ref netops:<id> (es ${t.externalRef})`, 4);
  check(/^TK-\d{4}-\d{4,}$/.test(t.number ?? ""), `numeración TK de la cola única (${t.number})`, 4);
  const first = (t.events ?? []).find((e) => e.kind === "sistema");
  check(first?.data?.externalId === S.t1.ext && first?.data?.source === "netops", "el primer evento sistema lleva el origen Vijor NetOps (panel del ERP)", 4);
  const again = await netops("tickets", { accountId: A.accountId, kind: "device_alert", severity: "critical", title: "SRV-ARCHIVOS dejó de reportar", externalId: S.t1.ext });
  await sleep(2000);
  const same = await ticketsByRef(A.accountId, S.t1.ext);
  check(again.status === 200 && same.length === 1, `el mismo id de NetOps en otra entrega no crea nada (tickets ${same.length})`, 4);
  const told = listOf(await msgs(`ticketId=${S.t1.id}`)).filter((m) => m.templateCode === "ticket_abierto" || String(m.toAddr ?? "").includes(A.phone));
  check(told.length === 0, `ningún mensaje al cliente desde el ERP (notify_customer false; hay ${told.length})`, 4);
  say(`${t.number} "${t.subject}" · ${t.channel} · ${t.kind} · ${t.priority}`);
});

await runStep(5, "Nota y resolución — nota de NetOps en el ticket; resolución tras 42 min; un ticket con alguien trabajando solo recibe la nota", async () => {
  const t1 = need(S.t1, "el ticket del paso 4");
  const sistema = (d) => (d.events ?? []).filter((e) => e.kind === "sistema").length;
  const before = sistema(await ticket(t1.id));
  const up = await netops(`tickets/${encodeURIComponent(t1.ext)}/update`, { note: "NetOps reinició el servicio de respaldo." });
  check(up.status === 200 && up.body?.status === "procesado", `ticket.updated procesado (${up.body?.status ?? detail(up.body)})`, 5);
  const noted = await waitFor(async () => (sistema(await ticket(t1.id)) > before ? true : undefined));
  check(noted, "la nota llegó como evento sistema", 5);
  const res = await netops(`tickets/${encodeURIComponent(t1.ext)}/resolve`, { durationMin: 42, cause: "Servicio reiniciado" });
  check(res.status === 200, `incident.resolved (HTTP ${res.status})`, 5);
  const solved = await waitFor(async () => {
    const d = await ticket(t1.id);
    return d.status === "resuelto" ? d : undefined;
  });
  check(solved?.resolutionCode === "alerta_resuelta", `resuelto por Vijor NetOps (alerta_resuelta; es ${solved?.status}/${solved?.resolutionCode})`, 5);
  const r2 = await netops("tickets", { accountId: A.accountId, kind: "backup_failed", severity: "warning", title: "Respaldo fallido en PC-GERENCIA" });
  const t2 = need(r2.body?.ticketId, "el segundo ticket");
  S.tickets.push(t2);
  await waitFor(() => ticket(t2));
  await post(`${MESA}/api/v1/tickets/${t2}/status`, { status: "esperando_cliente", note: "Esperamos que el cliente encienda la PC." });
  await netops(`tickets/${encodeURIComponent(r2.body.externalId)}/resolve`, { durationMin: 5 });
  await sleep(3000);
  const d2 = await ticket(t2);
  check(d2.status === "esperando_cliente", `ticket en esperando_cliente sigue así (es ${d2.status})`, 5);
  check((d2.events ?? []).some((e) => e.kind === "sistema" && e.body === "Vijor NetOps informó la resolución") || (d2.events ?? []).some((e) => e.kind === "sistema" && /NetOps/.test(String(e.body)) && e.data?.action === "resuelto"), "solo se agregó la nota de la resolución", 5);
  say(`${solved?.number ?? "TK-?"} resuelto por NetOps tras 42 min · ${d2.number} sigue en ${d2.status} con la nota de NetOps`);
});

await runStep(6, "Internet caído y reclamo — link_down en la sede 1 → enlace crítico; reclamo al operador como nota; nada de avisos ni facturación en el ERP", async () => {
  const site = need(A.siteIds?.[A.sites[0]], "la sede 1 de A");
  const r = await netops("tickets", { accountId: A.accountId, siteId: site, kind: "link_down", severity: "critical", title: "Enlace sin respuesta" });
  const id = need(r.body?.ticketId, "el ticket de internet caído");
  S.tickets.push(id);
  const t = await waitFor(() => ticket(id));
  check(t?.kind === "enlace" && t?.priority === "critica" && t?.subject === `Internet caído en ${A.sites[0]}`, `enlace · crítica · "${t?.subject}"`, 6);
  const cl = await netops("claims", { accountId: A.accountId, siteId: site, claimNumber: `R-${stamp}`, creditRequested: true, ticketExternalId: r.body.externalId });
  check(cl.status === 200 && cl.body?.status === "procesado", `carrier.claim.updated procesado (${cl.body?.status ?? detail(cl.body)})`, 6);
  const note = await waitFor(async () => (await ticket(id)).events?.find((e) => e.kind === "sistema" && String(e.body).startsWith("Reclamo al operador registrado en Vijor NetOps")));
  check(note?.body === `Reclamo al operador registrado en Vijor NetOps: número R-${stamp}. Se pidió al operador el crédito por el tiempo sin servicio.`, `nota: "${note?.body ?? "—"}"`, 6);
  await sleep(2000);
  const sent = listOf(await msgs(`ticketId=${id}`));
  check(sent.length === 0, `ningún mensaje del ERP por esta caída (al cliente ni al operador; hay ${sent.length})`, 6);
  const claimEvents = await outboxRows(INTEGRACIONES, "integraciones.ticket.actualizado.v1", (p) => p.ticketId === id && p.action === "reclamo_operador");
  check(claimEvents.length === 1, `un integraciones.ticket.actualizado {reclamo_operador} (hay ${claimEvents.length}); ningún evento para facturación`, 6);
  S.linkTicket = { id, ext: r.body.externalId };
  say(`${t?.number ?? "TK-?"} "${t?.subject}" · reclamo R-${stamp} anotado · avisos al cliente y reclamo: de Vijor NetOps`);
});

await runStep(7, "Cuenta no activa — B cancela dentro de la garantía → NetOps la recibe cancelada; un aviso para B se descarta", async () => {
  need(B.accountId, "la cuenta B (paso 2)");
  const full = await get(`${CLIENTES}/api/v1/accounts/${B.accountId}`);
  for (const c of (full.contracts ?? []).filter((x) => x.status !== "cancelado")) {
    const r = await call("POST", `${CLIENTES}/api/v1/contracts/${c.id}/cancel`, { reason: "demo Fase 8: cuenta no activa" });
    check(r.ok || r.status === 409, `cancelar ${c.number ?? c.id}: HTTP ${r.status}`, 7);
  }
  const off = await waitFor(async () => ((await get(`${CLIENTES}/api/v1/accounts/${B.accountId}`)).status === "cancelado" ? true : undefined), 30);
  check(off, "clientes: B cancelado", 7);
  const sim = await waitFor(async () => ((await netopsCustomer(B.accountId)).body?.status === "cancelado" ? true : undefined), 60);
  check(sim, "NetOps (simulado) recibió B cancelado", 7);
  const r = await netops("tickets", { accountId: B.accountId, kind: "device_alert", severity: "high", title: "Equipo sin reportar (cuenta cancelada)" });
  check(r.status === 200 && r.body?.status === "descartado" && r.body?.reason === "cuenta_no_activa", `aviso para B → descartado cuenta_no_activa (${r.body?.status ?? r.status} ${r.body?.reason ?? ""})`, 7);
  const none = listOf(await get(`${MESA}/api/v1/tickets?accountId=${B.accountId}&limit=50`)).filter((t) => t.channel === "monitor");
  check(none.length === 0, `mesa sin tickets de NetOps para B (hay ${none.length})`, 7);
  say(`B cancelado en clientes y en NetOps · aviso descartado · sin ticket`);
});

await runStep(8, "Uso mensual → usuarios facturados — NetOps cuenta equipos y usuarios; se factura por equipos (contrato firmado)", async () => {
  need(A.accountId, "la cuenta A");
  const U = A.users;
  const usage = (devices, users) => netops("usage", { accountId: A.accountId, period: P0, devicesCounted: devices, usersCounted: users, servers: 1 });
  const r1 = await usage(U + 3, U + 10);
  check(r1.status === 200 && r1.body?.status === "procesado", `usage.monthly ${U + 3} equipos / ${U + 10} usuarios procesado (${r1.body?.status ?? detail(r1.body)})`, 8);
  const row = await waitFor(async () => (await get(`${CLIENTES}/api/v1/accounts/${A.accountId}/user-counts`)).find((x) => x.period === P0 && x.counted === U + 3));
  check(row?.source === "netops" && row?.billed === U + 3, `clientes: contados ${row?.counted ?? "—"} (equipos, no usuarios), facturados ${row?.billed ?? "—"}, fuente ${row?.source ?? "—"}`, 8);
  const ev = await waitFor(async () => {
    const rows = await outboxRows(CLIENTES, "clientes.usuarios.actualizados.v1", (p) => p.accountId === A.accountId && p.period === P0);
    return rows.length > 0 ? rows : undefined;
  });
  check(ev?.length === 1 && ev[0].payload.source === "netops_count" && ev[0].payload.users === U + 3, `clientes.usuarios.actualizados {netops_count, ${U + 3}} (hay ${ev?.length ?? 0})`, 8);
  const fact = await waitFor(async () => {
    const r = psql("vijor_facturacion", `select u.counted from usage_user_counts u join subscription_components c on c.id = u.component_id where c.account_id = '${A.accountId}' and u.period = '${P0}'`);
    return r.includes(String(U + 3)) ? r : undefined;
  }, 30);
  check(fact, `facturacion registró el conteo ${U + 3} del mes (usage_user_counts)`, 8);
  const usoRows = () => outboxRows(INTEGRACIONES, "integraciones.uso.mensual.v1", (p) => p.accountId === A.accountId && p.period === P0);
  await usage(U + 3, U + 10);
  await sleep(2000);
  check((await usoRows()).length === 1, "los mismos valores otra vez: ningún evento nuevo", 8);
  await usage(U + 4, U + 10);
  const rev2 = await waitFor(async () => (await usoRows()).find((r) => r.payload.revision === 2));
  check(rev2?.payload?.devicesCounted === U + 4, `corrección → integraciones.uso.mensual revisión 2 (${rev2?.payload?.devicesCounted ?? "—"} equipos)`, 8);
  const flags = await flagsSnapshot();
  check(flags.get("usuario_adicional_automatico")?.implemented !== true, "usuario_adicional_automatico sigue OFF", 8);
  say(`contrato ${U} usuarios · NetOps: ${U + 3} equipos, ${U + 10} usuarios → se facturan ${row?.billed ?? "—"} · corrección a ${U + 4} = revisión 2`);
});

await runStep(9, "Bitácora — sesión remota auditada por NetOps → bitácora de accesos del cliente (una sola fila)", async () => {
  need(A.accountId, "la cuenta A");
  const id = `demo8-${stamp}-sesion`;
  const body = { accountId: A.accountId, technician: "tecnico-demo", technicianName: "Técnico Demo", device: "PC-CAJA", action: "remote_session", id };
  const r1 = await netops("access", body);
  check(r1.status === 200 && r1.body?.status === "procesado", `access.recorded procesado (${r1.body?.status ?? detail(r1.body)})`, 9);
  const rows = async () => {
    const r = await portal(REPORTES, "/access-log?quien=vijor&limit=100", A);
    return listOf(r.body?.items ?? r.body).filter((x) => x.source === "sesion_remota");
  };
  const found = await waitFor(async () => {
    const xs = await rows();
    return xs.length > 0 ? xs : undefined;
  }, 45);
  const row = found?.[0];
  check(row, "fila sesion_remota en GET /portal/access-log con la identidad del cliente", 9);
  check(row && (row.detail?.hostname === "PC-CAJA" || row.details?.hostname === "PC-CAJA" || row.resourceLabel === "PC-CAJA"), "el equipo aparece como hostname", 9);
  await netops("access", body);
  await sleep(3000);
  const after = await rows();
  check(after.length === 1, `repetir la misma sesión: una sola fila (hay ${after.length})`, 9);
  say(`sesión remota en PC-CAJA por ${row?.actor?.name ?? "Técnico Demo"} · productor ${row?.producer ?? "integraciones"}`);
});

await runStep(10, "Controles y candados — sin reporte, con controles faltantes y con los 9 controles del simulador; nunca PUT /flags", async () => {
  const live = await controls();
  const billing = { countedUsersBilling: (await get(`${FACT}/api/v1/status`)).countedUsersBilling === true };
  // T-NL row 2: integraciones down
  check(netopsLock("monitoreo_antivirus", null, billing) === NETOPS_UNAVAILABLE, `sin integraciones: "${NETOPS_UNAVAILABLE}"`, 10);
  // T-NL row 4: a stale (or missing) report — live when there is none, else the same view aged
  const stale = live.stale ? live : { ...live, stale: true };
  check(netopsLock("respaldo_nube", stale, billing) === LOCK_NETOPS_STALE, `reporte vencido: "${LOCK_NETOPS_STALE}"`, 10);
  // T-NL row 5: the simulator reports only some controls
  await netops("controls", { controls: [{ key: "endpoint.antivirus", active: true }, { key: "backup.cloud", active: false }] });
  const partial = await controls();
  const want5 = `${LOCK_NETOPS_CONTROL}: ${NETOPS_CONTROL_LABEL["backup.cloud"]}, ${NETOPS_CONTROL_LABEL["backup.restore_test"]}`;
  const got5 = netopsLock("respaldo_probado_mensual", partial, billing);
  check(got5 === want5, `controles faltantes: "${got5}"`, 10);
  check(netopsLock("monitoreo_antivirus", partial, billing) === null, "dev: monitoreo_antivirus sin candado con su control activo", 10);
  // T-NL row 8: dev with every simulator control active
  await netops("controls", { controls: ALL_CONTROL_KEYS.map((key) => ({ key, active: true })) });
  const all = await controls();
  check(all.source === "simulador" && all.controls.every((c) => c.real === false), "el simulador reporta los 9 controles con real: false", 10);
  const open = NETOPS_FLAGS.filter((k) => k !== "usuario_adicional_automatico").map((k) => [k, netopsLock(k, all, billing)]);
  check(open.every(([, l]) => l === null), `dev con los 9 controles: candados abiertos (${open.filter(([, l]) => l).map(([k, l]) => `${k}: ${l}`).join("; ") || "todos"})`, 10);
  // T-NL row 3: the same report outside dev (simulated integration)
  const staging = { ...all, envName: "staging" };
  const outside = NETOPS_FLAGS.map((k) => netopsLock(k, staging, billing));
  check(outside.every((l) => l === LOCK_NETOPS_SIMULATED), `fuera de dev: "${LOCK_NETOPS_SIMULATED}"`, 10);
  const realNoReal = { ...staging, mode: "real" };
  check(netopsLock("confidencialidad_bitacora", realNoReal, billing) === `${LOCK_NETOPS_CONTROL}: ${NETOPS_CONTROL_LABEL["audit.remote_access"]}`, "fuera de dev, real pero con controles de simulador: candado por control no real", 10);
  const s = await lockStatuses();
  check(reportLock("reporte_mensual", { reportes: { ...s.reportes, envName: "staging" }, notificaciones: s.notificaciones, netops: staging }) === LOCK_REPORTE, `reporte fuera de dev: "${LOCK_REPORTE}"`, 10);
  // leave the dev report with every control inactive: the ERP keeps every NetOps switch locked after the demo
  await netops("controls", { controls: ALL_CONTROL_KEYS.map((key) => ({ key, active: false })) });
  const flagsNow = await flagsSnapshot();
  check(NETOPS_FLAGS.every((k) => flagsNow.get(k)?.implemented !== true), "los 6 flags de Vijor NetOps siguen OFF (la demo no hace PUT /flags)", 10);
  say(`fuera de dev el ERP dice: "${LOCK_NETOPS_SIMULATED}" · reporte: "${LOCK_REPORTE}" · al final el simulador deja los controles inactivos`);
});

await runStep(11, "Reporte mensual comercial — informe técnico de NetOps publicado → reporte v2 con enlace; WhatsApp v1, correo v2", async () => {
  need(A.accountId, "la cuenta A");
  const rep = await netops("reports", { accountId: A.accountId, period: P0 });
  const url = need(rep.body?.url, "la URL del informe técnico");
  check(rep.status === 200 && rep.body?.status === "procesado", `report.published procesado (${rep.body?.status ?? detail(rep.body)})`, 11);
  const model = await waitFor(async () => {
    const m = await get(`${REPORTES}/api/v1/dev/reports/preview?accountId=${A.accountId}&period=${P0}`);
    return m.version === 2 && m.technical?.report?.url === url ? m : undefined;
  }, 45);
  check(model, "vista previa v2 con el enlace al informe técnico", 11);
  check(model && !model.alerts && !model.backups, "sin secciones de alertas ni respaldos", 11);
  check((model?.technical?.netopsTickets ?? 0) >= 2 && (model?.technical?.linkTickets ?? 0) >= 1, `avisos técnicos atendidos ${model?.technical?.netopsTickets ?? "—"} (internet caído ${model?.technical?.linkTickets ?? "—"})`, 11);
  let res;
  for (let i = 0; i < 6; i++) {
    res = await post(`${REPORTES}/api/v1/dev/reports/run`, { at: iso(DUE_P0), accountId: A.accountId });
    if (!(res?.skipped ?? []).some((x) => x.reason === "esperando_datos")) break;
    await sleep(5000);
  }
  const reportId = need(res?.generated?.[0], `el reporte de ${P0} (skipped ${JSON.stringify(res?.skipped ?? [])})`);
  const ev = need(await waitFor(async () => (await outboxRows(REPORTES, "reportes.reporte_mensual.generado.v1", (p) => p.reportId === reportId))[0]), "reportes.reporte_mensual.generado");
  check(ev.payload.technicalReport?.url === url && ev.payload.summary?.backupOkPercent === null, "el evento lleva technicalReport y backupOkPercent null", 11);
  const sent = await waitFor(async () => {
    const rows = listOf(await msgs(`accountId=${A.accountId}&templateCode=reporte_mensual&limit=20`)).filter((m) => m.correlation?.reportId === reportId);
    return rows.some((m) => m.channel === "whatsapp") && rows.some((m) => m.channel === "email") ? rows : undefined;
  }, 45);
  const wa = sent?.find((m) => m.channel === "whatsapp");
  const mail = sent?.find((m) => m.channel === "email");
  check(String(wa?.body ?? "").includes("con tus tickets, visitas, alertas, respaldos, equipos y facturas"), "WhatsApp: plantilla v1 aprobada por Meta (vijor_reporte_mensual)", 11);
  // CONTRACT §8: technicalLine = "\n- Informe técnico del mes (equipos, respaldos y enlaces): <url>", right after "Saldo vencido"
  const mailLines = String(mail?.body ?? "").split("\n");
  const saldo = mailLines.findIndex((l) => l.startsWith("- Saldo vencido:"));
  check(saldo >= 0 && mailLines[saldo + 1] === `- Informe técnico del mes (equipos, respaldos y enlaces): ${url}`, "correo v2: la línea del informe técnico va justo después de «Saldo vencido»", 11);
  check(!String(mail?.body ?? "").includes("Respaldos al día"), "el correo ya no dice «Respaldos al día»", 11);
  const b = await get(`${REPORTES}/api/v1/dev/reports/preview?accountId=${B.accountId}&period=${P0}`).catch(() => null);
  check(b && b.technical?.report === null, "una cuenta sin informe de NetOps: el reporte dice que todavía no está disponible", 11);
  // the PDF texts, rendered by reportes' own renderer (the HTML that Gotenberg prints) from the two preview models
  const htmlJs = join(ROOT, "services/reportes/dist/infrastructure/pdf/report.html.js");
  if (check(existsSync(htmlJs), "reportes compilado (renderReportHtml)", 11) && model) {
    const { renderReportHtml, TECHNICAL_REPORT_INTRO } = await import(pathToFileURL(htmlJs).href);
    const x = model.technical;
    const htmlA = renderReportHtml(model);
    check(htmlA.includes(`Avisos técnicos atendidos: ${x.netopsTickets + x.linkTickets} (internet caído: ${x.linkTickets})`), `PDF: "Avisos técnicos atendidos: ${x.netopsTickets + x.linkTickets} (internet caído: ${x.linkTickets})"`, 11);
    check(htmlA.includes("Informe técnico") && TECHNICAL_REPORT_INTRO === "El detalle técnico del mes (equipos, respaldos, alertas y disponibilidad de tus enlaces) está en el informe técnico de Vijor NetOps:", "PDF: sección «Informe técnico» con el texto del contrato", 11);
    check(htmlA.includes(TECHNICAL_REPORT_INTRO) && htmlA.includes(url), "PDF: el enlace al informe técnico de Vijor NetOps", 11);
    if (b) check(renderReportHtml(b).includes("el de este mes todavía no está disponible."), "PDF de B: «…el de este mes todavía no está disponible.»", 11);
  }
  say(`reporte …${reportId.slice(-8)} · "${firstLine(mail?.body)}" · informe técnico ${url}`);
});

await runStep(12, "Cancelación → NetOps — A cancela; NetOps (simulado) la recibe cancelada; envío enviado", async () => {
  need(A.accountId, "la cuenta A");
  const full = await get(`${CLIENTES}/api/v1/accounts/${A.accountId}`);
  for (const c of (full.contracts ?? []).filter((x) => x.status !== "cancelado")) {
    const r = await call("POST", `${CLIENTES}/api/v1/contracts/${c.id}/cancel`, { reason: "fin de la demo Fase 8" });
    check(r.ok || r.status === 409, `cancelar ${c.number ?? c.id} (${c.kind}): HTTP ${r.status}`, 12);
  }
  const sim = await waitFor(async () => {
    const c = await netopsCustomer(A.accountId);
    return c.body?.status === "cancelado" ? c : undefined;
  }, 60);
  check(sim, "NetOps (simulado) tiene A cancelado", 12);
  check(sim && sim.body.services?.support === false && sim.body.services?.conecta === false, "sin servicios en vigor", 12);
  const row = await waitFor(async () => listOf(await get(`${INTEGRACIONES}/api/v1/customers?limit=500`)).find((x) => x.accountId === A.accountId && x.status === "enviado"), 30);
  check(row, `envío de A: ${row?.status ?? "—"} (${row?.attempts ?? "?"} intentos)`, 12);
  say(`A cancelado y enviado a NetOps ${row?.pushedAt ? `el ${row.pushedAt}` : ""}`);
});

await runStep(13, "Cierre — flags iguales al paso 0, ningún flag ON con su candado cerrado, DLQ sin cambios, limpieza", async () => {
  for (const id of S.tickets) {
    const d = await attempt(13, `leer el ticket ${id}`, () => ticket(id));
    if (d && !["resuelto", "cerrado"].includes(d.status)) {
      const r = await call("POST", `${MESA}/api/v1/tickets/${id}/resolve`, { resolutionCode: "no_procede", note: "fin de la demo Fase 8" });
      check(r.ok || r.status === 409, `resolver ${d.number}: HTTP ${r.status}`, 13);
    }
  }
  const after = await flagsSnapshot();
  const changed = [...S.flagsBefore.keys(), ...after.keys()].filter((k, i, a) => a.indexOf(k) === i).filter((k) => S.flagsBefore.get(k)?.implemented !== after.get(k)?.implemented);
  check(changed.length === 0 && after.size === S.flagsBefore.size, `flags iguales al paso 0 (${after.size}; cambiaron: ${changed.join(", ") || "ninguno"})`, 13);
  const mods = NETOPS_FLAGS.map((k) => `${k}=${after.get(k)?.module ?? "—"}`);
  check(NETOPS_FLAGS.every((k) => after.get(k)?.module === "integraciones"), `los 6 flags de NetOps en el módulo integraciones (${mods.join(" ")})`, 13);
  const bad = await closedLocksOn();
  check(bad.length === 0, `ningún flag ON con el candado de NetOps o del reporte cerrado${bad.length ? `: ${bad.map(([k, l]) => `${k} (${l})`).join("; ")}` : ""}`, 13);
  await sleep(3000);
  const dlqAfter = await dlqCounts(jsm);
  S.grown = DLQ_SUBJECTS.filter((s) => dlqAfter[s] > dlqBefore[s]);
  for (const s of S.grown) check(false, `${s}: ${dlqBefore[s]} → ${dlqAfter[s]} mensajes (revisa .runs/${s.slice(4)}.log)`, 13);
  if (S.grown.length === 0) say(`DLQ sin mensajes nuevos (${DLQ_SUBJECTS.length} sujetos: ${fmtCounts(dlqAfter)})`);
  say(`retenciones "${HOLD_PREFIX}" en facturacion y reportes se mantienen; contratos de A y B cancelados; tickets resueltos`);
});

await nc.close().catch(() => undefined);
const verified = Array.from({ length: TOTAL_STEPS }, (_, i) => i).filter(passed).length;
if (failures.size > 0) {
  console.log("\nPasos con fallas:");
  for (const [n, labels] of [...failures.entries()].sort(([a], [b]) => a - b)) for (const label of labels) console.log(`   [${n}] ${label}`);
}
console.log(`\nFase 8: ${verified}/${TOTAL_STEPS} pasos verificados${(S.grown ?? []).length > 0 ? " · la DLQ creció" : ""}.\n`);
process.exit(verified === TOTAL_STEPS && (S.grown ?? []).length === 0 ? 0 : 1);
