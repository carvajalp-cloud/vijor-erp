#!/usr/bin/env node
// Guided demo of Phase 5 — Portal del cliente + Reportes (CONTRACT §15). Two TEST accounts sign (A Negocio with a
// portal contact, B Básico) and the demo talks to the services exactly like apps/portal does: every customer call
// carries the dev identity header `x-vijor-dev-user` (services run with AUTH_DISABLED=true in dev, D5), so the
// account always comes from the "token", never from the path. It proves account isolation on the four services,
// portal tickets, invoices (PDF, tokenized pay page, payment-method link, a partial manual payment), equipment (mesa's
// register; Phase 8: the technical inventory is Vijor NetOps'), Microsoft 365 altas/bajas through the simulated Graph
// adapter, the access log (throttled staff reads, a remote session audited by Vijor NetOps through integraciones, M365
// changes), the commercial monthly report with the link to the NetOps technical report on day 1 at 08:00 Panamá (PDF, WhatsApp + e-mail, tokenized
// link, once per account and month) and the staff alert when a report cannot be generated (account C, a clientes
// portal fixture). Only `reporte_mensual` may be switched ON (step 12, when steps 9 and 10 passed in this run).
// Needs: stack up (core + auth + pdf); catalogo 3010, ventas 3011, clientes 3012, mesa 3013, integraciones 3014,
// notificaciones 3015, facturacion 3016 and reportes 3019 with AUTH_DISABLED=true (dev), every mode simulated;
// web 3100 (tokenized pages). apps/portal and apps/tecnico stay stopped (RAM).
// Exit code: 0 = 14/14 steps verified and no new dead letters; 1 = a check failed or VIJOR_DLQ grew; 2 = a
// precondition of step [0] failed (nothing was created).
import { createHash, randomBytes, randomUUID } from "node:crypto";

import { connect } from "nats";

const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const CLIENTES = process.env.CLIENTES_URL ?? "http://localhost:3012";
const MESA = process.env.MESA_URL ?? "http://localhost:3013";
const INTEGRACIONES = process.env.INTEGRACIONES_URL ?? "http://localhost:3014";
const NOTIF = process.env.NOTIFICACIONES_URL ?? "http://localhost:3015";
const FACT = process.env.FACTURACION_URL ?? "http://localhost:3016";
const REPORTES = process.env.REPORTES_URL ?? "http://localhost:3019";
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
const AUTH = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};
const USER_AGENT = "VijorDemoP5/1.0 (pnpm demo:phase5)";
const HOLD_PREFIX = "TEST DEMO5 ";
const TOTAL_STEPS = 14;

// ── helpers (copied from phase4.mjs): step, say, call, json, waitFor, check, runStep, attempt, msgs, outbox, DLQ ──
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const say = (msg) => console.log(`   ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36);

/** fetch with a 60-s timeout; never throws on an HTTP status (the caller decides). */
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
      [b.errors?.[0]?.code ?? b.errors?.[0]?.path, b.errors?.[0]?.message ?? b.detail ?? b.message]
        .filter(Boolean)
        .join(" ") || JSON.stringify(b).slice(0, 200)
    );
  }
  return String(b ?? "").slice(0, 200);
};
const errCode = (b) => (b && typeof b === "object" ? (b.errors?.[0]?.code ?? b.code) : undefined);
const json = async (url, init = {}) => {
  const method = init.method ?? "GET";
  const r = await call(method, url, init.body, init.headers);
  if (!r.ok) throw new Error(`${method} ${url.replace(/\?.*$/, "")} → ${r.status} ${detail(r.body)}`);
  return r.body;
};
const get = (url, headers) => json(url, { headers });
const post = (url, body, headers) => json(url, { method: "POST", body, headers });
const patch = (url, body) => json(url, { method: "PATCH", body });
const put = (url, body) => json(url, { method: "PUT", body });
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
  }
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

const fmt = new Intl.DateTimeFormat("es-PA", {
  timeZone: "America/Panama",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const pa = (t) => (t === null || t === undefined ? "—" : fmt.format(new Date(t)));
const amountOf = (m) => (m && typeof m === "object" ? m.amount : m);
const listOf = (b) => (Array.isArray(b) ? b : (b?.items ?? b?.data ?? []));
const firstLine = (s) => {
  const line = String(s ?? "").split("\n")[0];
  return line.length > 130 ? `${line.slice(0, 130)}…` : line;
};

// ── Panamá time (UTC−5 all year, no DST; same rules as services/reportes/src/domain/time.ts) ──────────────────────
const H = 60 * 60 * 1000;
const DAY = 24 * H;
const MIN = 60 * 1000;
const PA = 5 * H;
const ms = (t) => (t instanceof Date ? t.getTime() : typeof t === "number" ? t : Date.parse(t));
const iso = (t) => new Date(ms(t)).toISOString();
const dayStartPa = (t) => Math.floor((ms(t) - PA) / DAY) * DAY + PA;
const isoDatePa = (t) => new Date(ms(t) - PA).toISOString().slice(0, 10);
const periodOf = (t) => isoDatePa(t).slice(0, 7);
/** 00:00 Panamá of day 1 of `p` ("YYYY-MM"). */
const periodStart = (p) => Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1, 1, 5);
const addPeriods = (p, k) => {
  const d = new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1 + k, 1));
  return d.toISOString().slice(0, 7);
};
/** The date people see for an exclusive deadline = Panamá date of (dueAt − 1 ms) (Phase-4 §17 H8). */
const dueDateOf = (dueAt) => isoDatePa(ms(dueAt) - 1);

// ── money in integer cents (sums and halves only; the services own every money rule) ─────────────────────────────
const cents = (x) => {
  const s = String(amountOf(x) ?? "0").trim();
  const neg = s.startsWith("-");
  const [i, f = ""] = s.replace(/^[-+]/, "").split(".");
  const v = Number(i) * 100 + Number((f + "00").slice(0, 2));
  return neg ? -v : v;
};
const fromCents = (c) => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;

// ── the portal's identity (§15): base64url JSON of the dev user, honoured only under AUTH_DISABLED (kit §4.1) ────
const devUser = (u) => ({ "x-vijor-dev-user": Buffer.from(JSON.stringify(u), "utf8").toString("base64url") });
const asCustomer = (accountId, name, email) =>
  devUser({ sub: `demo-${accountId.slice(-8)}`, name, email, roles: ["cliente"], accountId, clientId: "portal" });
const as = (X, email) => asCustomer(X.accountId, `Ana Demo ${X.tag}`, email ?? X.email);
const portal = (base, path, X, init = {}) => call(init.method ?? "GET", `${base}/api/v1/portal${path}`, init.body, { ...as(X, init.email), "user-agent": USER_AGENT });

// ── service shortcuts ────────────────────────────────────────────────────────────────────────────────────────────
const msgs = (query) => get(`${NOTIF}/api/v1/messages?${query}`);
const outbox = (base, subject) => get(`${base}/api/v1/dev/outbox?subject=${encodeURIComponent(subject)}&limit=100`);
const outboxRows = async (base, subject, pred = () => true) => listOf(await outbox(base, subject)).filter((r) => pred(r.payload ?? {}));
/** POST facturacion /dev/billing/run {at, accountId} (Phase-4 helper). */
const bill = async (accountId, at) => {
  const res = await post(`${FACT}/api/v1/dev/billing/run`, { at: iso(at), accountId });
  const failed = Object.entries(res?.stages ?? {}).filter(([, v]) => v === "error").map(([k]) => k);
  if (failed.length) throw new Error(`el barrido de facturación al ${pa(at)} falló en: ${failed.join(", ")}`);
  return res;
};
const invoicesOf = async (accountId) => listOf(await get(`${FACT}/api/v1/invoices?accountId=${accountId}&limit=200`));
const accountMsgs = async (acc, code, corr) =>
  listOf(await msgs(`accountId=${acc}&templateCode=${code}&limit=100`)).filter(
    (m) => !corr || Object.entries(corr).every(([k, v]) => m.correlation?.[k] === v),
  );
const bothChannels = (rows) => rows.some((m) => m.channel === "whatsapp") && rows.some((m) => m.channel === "email");
const internalMsgs = async (code, text) => listOf(await msgs(`templateCode=${code}&limit=100`)).filter((m) => String(m.body ?? "").includes(text));
const SENT = new Set(["sent", "delivered", "read"]);
/** GET a PDF (optionally as the portal customer); checks the content type and the magic bytes. */
const pdfOk = async (url, headers = {}) => {
  const res = await fetch(url, { headers: { ...AUTH, ...headers }, signal: AbortSignal.timeout(60_000) });
  const bytes = Buffer.from(await res.arrayBuffer());
  const ok = res.ok && /application\/pdf/.test(res.headers.get("content-type") ?? "") && bytes.subarray(0, 4).toString() === "%PDF";
  return { ok, status: res.status, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
};
const reportsOf = async (accountId) => listOf(await get(`${REPORTES}/api/v1/accounts/${accountId}/reports`));
const preview = (accountId, period) => get(`${REPORTES}/api/v1/dev/reports/preview?accountId=${accountId}&period=${period}`);
const runReports = (at, accountId, extra = {}) => post(`${REPORTES}/api/v1/dev/reports/run`, { at: iso(at), ...(accountId ? { accountId } : {}), ...extra });
/** `skipped` reasons of /dev/reports/run: sin_contrato_en_el_periodo, ya_generado, fallido, esperando_datos, reportes_desactivados. */
const skippedReasons = (res) => (res?.skipped ?? []).map((s) => s.reason);
const fmtSkipped = (res) => skippedReasons(res).join(", ") || "—";
/**
 * A single-account run waits up to 20 s for the data durables to drain; before the freshness deadline it answers
 * `generated: []` with `esperando_datos` when the lag stays above 0 longer than that. Ask again (at most 6 times).
 */
const runReportsReady = async (at, accountId, extra = {}) => {
  let res;
  for (let i = 0; i < 6; i++) {
    res = await runReports(at, accountId, extra);
    if (!skippedReasons(res).includes("esperando_datos")) return res;
    say(`reportes espera datos (los consumidores aún tienen eventos pendientes); se pide de nuevo (${i + 1}/6)`);
    await sleep(5000);
  }
  return res;
};
/** Every page of the customer's access log (newest first). */
async function accessLog(X, quien) {
  const items = [];
  let cursor;
  for (let i = 0; i < 6; i++) {
    const q = new URLSearchParams({ quien, limit: "100", ...(cursor ? { cursor } : {}) });
    const r = await portal(REPORTES, `/access-log?${q}`, X);
    if (!r.ok) throw new Error(`GET /portal/access-log → ${r.status} ${detail(r.body)}`);
    items.push(...(r.body?.items ?? []));
    cursor = r.body?.nextCursor;
    if (!cursor) break;
  }
  return items;
}
const ticketsOf = async (accountId) => listOf(await get(`${MESA}/api/v1/tickets?accountId=${accountId}&limit=100`));

const DLQ_SUBJECTS = ["dlq.catalogo", "dlq.ventas", "dlq.clientes", "dlq.mesa", "dlq.integraciones", "dlq.notificaciones", "dlq.facturacion", "dlq.reportes"];
/** Phase 8: one simulated Vijor NetOps delivery through integraciones (signed by the simulator, same ingest path). */
const netops = (path, body) => call("POST", `${INTEGRACIONES}/api/v1/dev/netops/${path}`, body);
async function dlqCounts(jsm) {
  const info = await jsm.streams.info("VIJOR_DLQ", { subjects_filter: "dlq.>" });
  const subjects = info.state.subjects ?? {};
  return Object.fromEntries(DLQ_SUBJECTS.map((s) => [s, subjects[s] ?? 0]));
}
const fmtCounts = (c) =>
  Object.entries(c)
    .map(([s, n]) => `${s.slice(4)}=${n}`)
    .join(" ");

/**
 * §0.4: the only flag this demo may switch, and the three that stay OFF with the ERP's lock reason. The texts are
 * copied verbatim from apps/erp/src/lib/flags.ts (LOCK_GRAPH, NO_CONTROL; Phase 8: LOCK_NETOPS_SIMULATED of
 * `netopsLock` outside dev; reportLock outside dev = LOCK_REPORTE with the NetOps technical report) and asserted in
 * apps/erp/e2e/portal-admin.spec.ts and integraciones.spec.ts: change them together (demo:phase8 --self-check-locks
 * checks the NetOps texts against flags.ts).
 */
const REPORT_FLAG = "reporte_mensual";
const REPORT_PROOFS = [9, 10];
const REPORT_LOCK_OUTSIDE_DEV = "Requiere WhatsApp, correo e informe técnico de Vijor NetOps reales";
const OFF_FLAGS = [
  ["m365_administrado", "Requiere Microsoft Graph conectado"],
  ["confidencialidad_bitacora", "Requiere Vijor NetOps conectado: la integración está en modo simulado"],
  ["mfa_cuentas", "Sin control implementado: no se puede publicar todavía"],
];
const PHASE4_FLAGS = ["cobro_automatico", "combo_10", "garantia_primer_mes", "precio_congelado_12m", "salida_por_sla"];
const SIGNER = {
  signerName: "Ana Pérez",
  signerIdType: "cedula",
  signerIdNumber: "8-123-4567",
  signerRole: "Gerente general",
  accepted: true,
  authorityDeclared: true,
  remoteAccessAuthorized: true,
};

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const T0 = Date.now();
const P0 = periodOf(T0);
const P1 = addPeriods(P0, 1);
const PREV = addPeriods(P0, -1);
/** Day 1 of the next month at 08:00 Panamá: when the report of P0 is due (D18). */
const DUE_P0 = periodStart(P1) + 8 * H;
/** Day 1 of the current month at 08:00 Panamá: when the report of the previous month was due (step 11). */
const DUE_PREV = periodStart(P0) + 8 * H;
const phoneA = "6" + String(T0).slice(-7);
const phoneB = "6" + String(T0 + 7).slice(-7);
const S = { tickets: [] };
const A = { tag: "A", company: `${HOLD_PREFIX}Ferretería ${stamp}, S.A.`, phone: phoneA, email: `demo5a+${stamp}@vijor.test`, plan: "negocio", users: 12 };
const B = { tag: "B", company: `${HOLD_PREFIX}Clínica ${stamp}, S.A.`, phone: phoneB, email: `demo5b+${stamp}@vijor.test`, plan: "basico", users: 5 };
const C = { tag: "C", company: `${HOLD_PREFIX}Falla ${stamp}, S.A.`, email: `demo5c+${stamp}@vijor.test` };

console.log("\nDemo de la Fase 5: portal del cliente y reportes");
console.log(
  "Requisitos: los de pnpm demo:phase4 más reportes (3019) con AUTH_DISABLED=true y ENV_NAME=dev; clientes con\n" +
    "GRAPH_MODE=simulated; todos los modos simulados. El portal y la app de técnicos quedan apagados (RAM).",
);
console.log(`Corrida ${stamp} · inicio ${pa(T0)} · mes del reporte ${P0} (se envía el ${pa(DUE_P0)})`);

step(0, "Servicios listos, modos simulados y cuentas retenidas — /health/ready ×8 · /status · /dev/billing/hold · /dev/reports/hold");
ran.add(0);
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
  ["facturacion", FACT],
  ["reportes", REPORTES],
];
const notReady = [];
for (const [name, base] of SERVICES) {
  const r = await call("GET", `${base}/health/ready`).catch(() => ({ status: 0 }));
  if (r.status !== 200) notReady.push(`${name} (${r.status || "sin respuesta"})`);
}
{
  const r = await call("GET", `${WEB}/`).catch(() => ({ status: 0 }));
  if (r.status !== 200) notReady.push(`web (${r.status || "sin respuesta"})`);
}
if (notReady.length > 0) await abort(`servicios sin respuesta: ${notReady.join(", ")}`);
let factStatus, notifStatus, intStatus, cliStatus, repStatus;
try {
  [factStatus, notifStatus, intStatus, cliStatus, repStatus] = await Promise.all([
    get(`${FACT}/api/v1/status`),
    get(`${NOTIF}/api/v1/status`),
    get(`${INTEGRACIONES}/api/v1/status`),
    get(`${CLIENTES}/api/v1/status`),
    get(`${REPORTES}/api/v1/status`),
  ]);
} catch (err) {
  await abort(`no se pudo leer /status: ${err instanceof Error ? err.message : String(err)}`);
}
if (notifStatus.whatsappMode !== "simulated" || notifStatus.emailMode !== "simulated") {
  await abort(`notificaciones no está en modo simulado (whatsapp=${notifStatus.whatsappMode}, email=${notifStatus.emailMode})`);
}
if (factStatus.envName !== "dev") await abort(`facturacion no está en dev (envName=${factStatus.envName}): los /dev/* no existen fuera de dev`);
if (factStatus.paymentsMode !== "simulated" || factStatus.pacMode !== "simulated") {
  await abort(`facturacion no está en modo simulado (pagos ${factStatus.paymentsMode}, PAC ${factStatus.pacMode})`);
}
if (factStatus.billingEnabled !== true) await abort("facturacion tiene BILLING_ENABLED=false: el paso 4 no puede emitir la factura");
if (intStatus.mode !== "simulated" || intStatus.devTools !== true) await abort(`integraciones sin el simulador de Vijor NetOps (mode=${intStatus.mode}): /dev/netops/* responde 403 (pasos 7 y 8)`);
if (cliStatus.graphMode !== "simulated") await abort(`clientes no tiene Microsoft 365 simulado (graphMode=${cliStatus.graphMode}): la demo nunca toca un Microsoft 365 real`);
if (repStatus.envName !== "dev") await abort(`reportes no está en dev (envName=${repStatus.envName})`);
if (repStatus.storageOk !== true || repStatus.gotenbergOk !== true) {
  await abort(`reportes sin almacenamiento o sin Gotenberg (storageOk=${repStatus.storageOk}, gotenbergOk=${repStatus.gotenbergOk})`);
}
if (repStatus.reportsEnabled !== true) await abort("reportes tiene REPORTS_ENABLED=false");
{
  const probe = await call("GET", `${REPORTES}/api/v1/reports`).catch(() => ({ status: 0 }));
  if (probe.status === 401) await abort("reportes pide token (HTTP 401): pon AUTH_DISABLED=true en services/reportes/.env (solo dev)");
}
let jsm;
let dlqBefore;
try {
  nc = await connect({ servers: NATS_URL, name: "demo-phase5" });
  jsm = await nc.jetstreamManager();
  dlqBefore = await dlqCounts(jsm);
} catch (err) {
  await abort(`NATS ${NATS_URL}: ${err instanceof Error ? err.message : String(err)}`);
}
try {
  // runbook §5d: ventas quotes from its catalogue read model; republish so the signatures of step 1 use today's prices
  const money2 = (v) => (v === null || v === undefined || v === "" ? null : Number(v).toFixed(2));
  const drift = async () => {
    const [plans, sold] = await Promise.all([get(`${CATALOGO}/api/v1/plans`), get(`${VENTAS}/api/v1/catalog`)]);
    const known = new Map((sold?.plans ?? []).map((p) => [p.code, p]));
    return plans
      .filter((p) => p.price !== null && p.price !== undefined)
      .filter((p) => {
        const v = known.get(p.code);
        return !v || money2(v.price) !== money2(p.price) || v.visitsIncluded !== p.visitsIncluded || v.name !== p.name;
      })
      .map((p) => p.code);
  };
  await post(`${CATALOGO}/api/v1/admin/republish`);
  const d = (await waitFor(async () => ((await drift()).length === 0 ? [] : undefined))) ?? (await drift());
  if (d.length > 0) await abort(`ventas no tomó el catálogo republicado (${d.join(", ")})`);
} catch (err) {
  await abort(`no se pudo comparar ni republicar el catálogo: ${err instanceof Error ? err.message : String(err)}`);
}
try {
  S.flagsBefore = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
  const held = await post(`${FACT}/api/v1/dev/billing/hold`, { on: true, companyPrefix: HOLD_PREFIX });
  if (!(held.companyPrefixes ?? []).includes(HOLD_PREFIX)) await abort(`facturacion no registró la retención "${HOLD_PREFIX}"`);
  const rep = await post(`${REPORTES}/api/v1/dev/reports/hold`, { prefix: HOLD_PREFIX });
  if (!(rep.holds?.prefixes ?? []).includes(HOLD_PREFIX)) await abort(`reportes no registró la retención "${HOLD_PREFIX}"`);
  say(`retenciones de reportes: ${(rep.holds?.prefixes ?? []).map((p) => `"${p}"`).join(", ")} (el barrido automático no reporta esas cuentas; solo /dev/reports/run)`);
} catch (err) {
  await abort(`no se pudo retener "${HOLD_PREFIX}": ${err instanceof Error ? err.message : String(err)}`);
}
say(`notificaciones ${notifStatus.whatsappMode}/${notifStatus.emailMode} · facturacion pagos ${factStatus.paymentsMode}, PAC ${factStatus.pacMode} · integraciones ${intStatus.mode} · Microsoft 365 ${cliStatus.graphMode} (MFA del portal ${cliStatus.portalMfa ? "sí" : "no"})`);
say(`reportes ${repStatus.envName}: envío a las ${repStatus.sendHour ?? 8}:00 · almacenamiento ${repStatus.storageOk ? "OK" : "—"} · Gotenberg ${repStatus.gotenbergOk ? "OK" : "—"} · pendientes ${repStatus.pending ?? 0} · fallidos ${repStatus.failed ?? 0} · DLQ previa: ${fmtCounts(dlqBefore)}`);
say(`flags: ${[REPORT_FLAG, ...OFF_FLAGS.map(([k]) => k)].map((k) => `${k}=${S.flagsBefore.get(k)}`).join(" ")}`);
if (!notifStatus.internalWhatsapp || !notifStatus.internalEmail) say("\x1b[33maviso: NOTIF_INTERNAL_* sin configurar: la alerta interna del paso 11 no se puede verificar\x1b[0m");

/** quote → accept → OTP → sign (Phase-4 helper); fills the account, its contracts and the portal contact. */
async function signUp(X, n) {
  const lead = await post(`${VENTAS}/api/v1/leads/manual`, { name: `Ana Demo ${X.tag} ${stamp}`, company: X.company, phone: X.phone, email: X.email, need: "soporte", users: X.users });
  const quote = await post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, { supportPlanCode: X.plan, users: X.users });
  const sent = await post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
  const accepted = await post(`${VENTAS}/api/v1/quotes/${quote.id}/public/accept?token=${sent.token}`, {
    company: X.company,
    ruc: `155${stamp}${X.tag === "A" ? 1 : 2}-1-2020`,
    dv: "45",
    legalRepresentative: "Ana Pérez",
    billingEmail: X.email,
    whatsapp: X.phone,
    securityContactEmail: "seguridad@demo.test",
    sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }],
    consent: true,
    turnstileToken: "demo",
  });
  const tok = accepted.contractToken;
  await post(`${VENTAS}/api/v1/contracts/${accepted.contractId}/public/otp?token=${tok}`, { channel: "whatsapp" });
  const otp = await waitFor(async () => listOf(await msgs("templateCode=firma_otp&limit=50")).find((m) => m.correlation?.contractId === accepted.contractId));
  const code = need(/\b(\d{6})\b/.exec(otp?.body ?? "")?.[1], `el código de firma de ${X.tag}`);
  await post(`${VENTAS}/api/v1/contracts/${accepted.contractId}/public/sign?token=${tok}`, { code, ...SIGNER }, { "user-agent": USER_AGENT });
  const contract = await get(`${VENTAS}/api/v1/contracts/${accepted.contractId}`);
  const acc = need(
    await waitFor(async () => listOf(await get(`${CLIENTES}/api/v1/accounts`)).find((a) => a.company === X.company), 45),
    `la cuenta ${X.tag} en clientes`,
  );
  const full = await get(`${CLIENTES}/api/v1/accounts/${acc.id}`);
  Object.assign(X, { contractNumber: contract.number, accountId: acc.id, siteId: full.sites?.[0]?.id, full });
  return X;
}

await runStep(1, "Dos clientes firman — cotización → aceptación → firma; usuario del portal y modelos de lectura", async () => {
  await signUp(A, 1);
  await signUp(B, 1);
  for (const X of [A, B]) say(`${X.contractNumber}: ${X.company} · ${X.plan} ${X.users} usuarios · cuenta …${X.accountId.slice(-8)}`);
  const kc = (X) => (X.full.contacts ?? []).some((c) => c.keycloakUserId) || (X.full.keycloakUserIds ?? []).length > 0;
  const withUser = await waitFor(async () => {
    A.full = await get(`${CLIENTES}/api/v1/accounts/${A.accountId}`);
    return kc(A);
  }, 20);
  check(withUser, "A tiene su usuario del portal (keycloakUserId del contacto)", 1);
  for (const X of [A, B]) {
    const mesa = await waitFor(async () => (await get(`${MESA}/api/v1/accounts/${X.accountId}/visit-quota`))?.included >= 0, 30);
    check(mesa, `${X.tag}: mesa conoce la cuenta y su contrato (cupo de visitas)`, 1);
    const fact = await waitFor(async () => ((await get(`${FACT}/api/v1/accounts/${X.accountId}/billing`)).subscriptions ?? []).length > 0, 30);
    check(fact, `${X.tag}: facturacion tiene su suscripción`, 1);
    const rep = await waitFor(() => preview(X.accountId, P0), 30);
    check(rep?.account?.accountId === X.accountId, `${X.tag}: reportes ya tiene la cuenta (vista previa de ${P0})`, 1);
    const sent = await waitFor(async () => (await get(`${INTEGRACIONES}/api/v1/dev/netops/customers/${X.accountId}`))?.body?.status === "activo", 30);
    check(sent, `${X.tag}: integraciones envió la cuenta a Vijor NetOps (simulado)`, 1);
  }
});

await runStep(2, "El portal solo ve su propia cuenta — /portal/* con la identidad del cliente; el personal recibe 403", async () => {
  need(A.accountId && B.accountId, "las cuentas del paso 1");
  const me = await portal(CLIENTES, "/me", A);
  check(me.status === 200 && me.body?.accountId === A.accountId, `clientes /portal/me = A (HTTP ${me.status} ${me.body?.company ?? detail(me.body)})`, 2);
  const tb = await portal(MESA, "/tickets", B, { method: "POST", body: { clientRequestId: randomUUID(), subject: "La impresora de recepción no imprime", description: "Desde esta mañana sale una hoja en blanco." } });
  check(tb.status === 201 && tb.body?.id, `B abre un ticket desde el portal (HTTP ${tb.status} ${tb.body?.number ?? detail(tb.body)})`, 2);
  B.ticket = tb.body;
  if (B.ticket?.id) {
    const cross = await portal(MESA, `/tickets/${B.ticket.id}`, A);
    check(cross.status === 404, `A no ve el ticket de B: HTTP ${cross.status} (404)`, 2);
  }
  const inv = await portal(FACT, "/invoices", A);
  const bInvoices = (await invoicesOf(B.accountId)).map((i) => i.id);
  check(inv.status === 200 && (inv.body?.invoices ?? []).every((i) => !bInvoices.includes(i.id)), `facturacion /portal/invoices de A responde sin facturas de B (HTTP ${inv.status})`, 2);
  const log = await accessLog(A, "todos");
  const bTicketLabel = B.ticket?.number;
  check(!log.some((r) => bTicketLabel && r.resourceLabel === bTicketLabel), "la bitácora de A no tiene filas de B", 2);
  const probes = [
    ["clientes", `${CLIENTES}/api/v1/portal/me`],
    ["mesa", `${MESA}/api/v1/portal/tickets`],
    ["facturacion", `${FACT}/api/v1/portal/invoices`],
    ["reportes", `${REPORTES}/api/v1/portal/reports`],
  ];
  const seen = [];
  for (const [name, url] of probes) {
    const r = await call("GET", url);
    seen.push(`${name} ${r.status} ${errCode(r.body) ?? ""}`.trim());
    check(r.status === 403 && errCode(r.body) === "solo_clientes", `${name}: el usuario del personal recibe 403 solo_clientes (HTTP ${r.status} ${errCode(r.body) ?? detail(r.body)})`, 2);
  }
  say(`A = ${me.body?.company ?? "—"} · ticket de B ${B.ticket?.number ?? "—"} invisible para A · sin identidad de cliente: ${seen.join(" · ")}`);
});

await runStep(3, "Tickets desde el portal — crear, repetir, responder; notas internas ocultas; ticket resuelto no acepta respuesta", async () => {
  need(A.accountId && B.accountId, "las cuentas del paso 1");
  const R1 = randomUUID();
  const body = { clientRequestId: R1, subject: "No hay internet en la oficina", description: "Desde las 9:00 ninguna computadora navega.", ...(A.siteId ? { siteId: A.siteId } : {}) };
  const first = await portal(MESA, "/tickets", A, { method: "POST", body });
  check(first.status === 201 && /^TK-\d{4}-\d{4,}$/.test(first.body?.number ?? ""), `ticket ${first.body?.number ?? "—"} (HTTP ${first.status} ${first.ok ? "" : detail(first.body)})`, 3);
  const t = need(first.body?.id && first.body, "el ticket de A");
  A.ticket = t;
  const full = await get(`${MESA}/api/v1/tickets/${t.id}`);
  check(full.channel === "portal", `canal portal (es ${full.channel})`, 3);
  const again = await portal(MESA, "/tickets", A, { method: "POST", body });
  const replayed = again.headers.get("idempotent-replayed") === "true" || again.body?.replayed === true;
  check(again.ok && again.body?.id === t.id && replayed, `la repetición devuelve el mismo ticket (HTTP ${again.status}, repetido ${replayed})`, 3);
  const foreign = await portal(MESA, "/tickets", B, { method: "POST", body });
  check(foreign.status === 409 && errCode(foreign.body) === "conflicto_idempotencia", `la misma clave desde B → 409 conflicto_idempotencia (HTTP ${foreign.status} ${errCode(foreign.body) ?? ""})`, 3);
  await post(`${MESA}/api/v1/tickets/${t.id}/events`, { kind: "nota", body: "Nota interna: revisar el router de la sede." });
  await post(`${MESA}/api/v1/tickets/${t.id}/events`, { kind: "mensaje", body: "Hola, ya estamos revisando tu enlace." });
  const view = await portal(MESA, `/tickets/${t.id}`, A);
  const evs = view.body?.events ?? [];
  check(evs.some((e) => e.kind === "mensaje" && String(e.body).includes("ya estamos revisando")), "el cliente ve el mensaje del personal", 3);
  check(!evs.some((e) => String(e.body).includes("Nota interna")), "el cliente no ve la nota interna", 3);
  check(evs.every((e) => e.kind === "mensaje" || e.kind === "estado"), `solo mensajes y cambios de estado (tipos: ${[...new Set(evs.map((e) => e.kind))].join(", ")})`, 3);
  const reply = await portal(MESA, `/tickets/${t.id}/messages`, A, { method: "POST", body: { clientRequestId: randomUUID(), body: "Gracias, aquí sigo pendiente." } });
  check(reply.status === 201 && reply.body?.direction === "in", `respuesta del cliente (HTTP ${reply.status})`, 3);
  const upd = await waitFor(async () => (await outboxRows(MESA, "mesa.ticket.actualizado.v1", (p) => p.ticketId === t.id && p.change === "mensaje_cliente"))[0]);
  check(upd && upd.payload.ackCustomer === false, "mesa.ticket.actualizado {change mensaje_cliente, ackCustomer false}", 3);
  const opened = await waitFor(async () => {
    const rows = (await accountMsgs(A.accountId, "ticket_abierto", { ticketId: t.id })).filter((m) => m.channel === "whatsapp");
    return rows.length > 0 ? rows : undefined;
  });
  check(opened, "ticket_abierto en cola para el WhatsApp de A", 3);
  await post(`${MESA}/api/v1/tickets/${t.id}/resolve`, { resolutionCode: "resuelto_remoto", customerSummary: "Se reinició el router de la sede." });
  const late = await portal(MESA, `/tickets/${t.id}/messages`, A, { method: "POST", body: { clientRequestId: randomUUID(), body: "¿Sigue abierto?" } });
  check(late.status === 409 && errCode(late.body) === "ticket_closed", `ticket resuelto → 409 ticket_closed (HTTP ${late.status} ${errCode(late.body) ?? ""})`, 3);
  say(`${t.number} por el portal · repetición = mismo ticket · nota oculta · respuesta del cliente · aviso por WhatsApp: "${firstLine(opened?.[0]?.body)}"`);
});

await runStep(4, "Facturas, PDF y pago — factura de A, «Ver y pagar», medio de pago y un abono parcial", async () => {
  need(A.accountId, "la cuenta A");
  await bill(A.accountId, Date.now() + MIN);
  const listed = need(
    await waitFor(async () => {
      const r = await portal(FACT, "/invoices", A);
      return (r.body?.invoices ?? []).length > 0 ? r.body : undefined;
    }, 20),
    "la factura de A en /portal/invoices",
  );
  const inv = listed.invoices[0];
  A.invoice = inv;
  check(listed.invoices.length === 1, `una factura en el portal (hay ${listed.invoices.length})`, 4);
  check(["pendiente", "vencida"].includes(inv.status) && cents(inv.balance) > 0, `estado ${inv.status}, saldo $${amountOf(inv.balance)}`, 4);
  const payPath = inv.payUrl ? new URL(inv.payUrl) : null;
  check(payPath?.pathname.startsWith("/factura/") && /token=/.test(inv.payUrl), `payUrl ${String(inv.payUrl ?? "—").replace(/token=[0-9a-f]+/, "token=…")}`, 4);
  if (inv.payUrl && !inv.payUrl.startsWith(`${WEB}/factura/`)) say(`\x1b[33maviso: payUrl no empieza con ${WEB} (PUBLIC_SITE_URL de facturacion es otro)\x1b[0m`);
  if (payPath) {
    const page = await fetch(`${WEB}${payPath.pathname}${payPath.search}`, { signal: AbortSignal.timeout(30_000) }).catch(() => ({ status: 0 }));
    check(page.status === 200, `la página de pago responde 200 (HTTP ${page.status})`, 4);
  }
  const pdf = await pdfOk(`${FACT}/api/v1/portal/invoices/${inv.id}/pdf`, as(A));
  check(pdf.ok, `PDF de la factura desde el portal (HTTP ${pdf.status}, ${pdf.size} bytes)`, 4);
  const solicitados = async () => (await outboxRows(FACT, "facturacion.medio_pago.solicitado.v1", (p) => p.accountId === A.accountId)).length;
  const before = await solicitados();
  const s1 = await portal(FACT, "/payment-setups", A, { method: "POST", body: {} });
  const s2 = await portal(FACT, "/payment-setups", A, { method: "POST", body: {} });
  check(s1.ok && s2.ok && s1.body?.url && s1.body.url === s2.body?.url && s2.body?.reused === true, `dos pedidos → el mismo enlace (reused ${s1.body?.reused}/${s2.body?.reused})`, 4);
  const setupUrl = s1.body?.url ? new URL(s1.body.url) : null;
  check(setupUrl?.pathname.startsWith("/cobro-automatico/"), `enlace ${setupUrl?.pathname ?? "—"}`, 4);
  if (setupUrl) {
    const page = await fetch(`${WEB}${setupUrl.pathname}${setupUrl.search}`, { signal: AbortSignal.timeout(30_000) }).catch(() => ({ status: 0 }));
    check(page.status === 200, `la página de medio de pago responde 200 (HTTP ${page.status})`, 4);
  }
  await sleep(2000);
  const after = await solicitados();
  check(after === before, `el portal no envió medio_pago.solicitado (antes ${before}, después ${after})`, 4);
  const halfC = Math.floor(cents(inv.balance) / 2);
  await post(`${FACT}/api/v1/invoices/${inv.id}/manual-payments`, { amount: fromCents(halfC), paidAt: new Date().toISOString(), reference: `DEMO5-${stamp}`, channel: "transferencia" });
  const paid = await waitFor(async () => (await outboxRows(FACT, "facturacion.pago.registrado.v1", (p) => p.invoiceId === inv.id))[0]);
  const expectedC = cents(inv.balance) - halfC;
  check(paid && paid.payload.partial === true && cents(paid.payload.balanceAfter) === expectedC, `facturacion.pago.registrado {partial true, balanceAfter ${fromCents(expectedC)}} (es ${amountOf(paid?.payload?.balanceAfter) ?? "—"})`, 4);
  const now = await portal(FACT, "/invoices", A);
  const shown = (now.body?.invoices ?? []).find((i) => i.id === inv.id);
  check(shown && cents(shown.balance) === expectedC, `el portal muestra el saldo $${fromCents(expectedC)} (es ${amountOf(shown?.balance) ?? "—"})`, 4);
  say(`${inv.number}${inv.fiscalNumber ? ` (N.º fiscal ${inv.fiscalNumber})` : ""} · total $${amountOf(inv.total)} · abono $${fromCents(halfC)} → saldo $${fromCents(expectedC)} · ${inv.testDocument ? "documento de prueba" : "documento"}`);
});

await runStep(5, "Equipos — registro de mesa (equipos del cliente y en comodato); el inventario técnico vive en Vijor NetOps", async () => {
  need(A.accountId, "la cuenta A");
  const site = A.siteId ? { siteId: A.siteId } : {};
  await post(`${MESA}/api/v1/accounts/${A.accountId}/equipment`, { clientEventId: randomUUID(), type: "laptop", hostname: "TEST-LAP-01", serial: `LAP-${stamp}`, ...site });
  await post(`${MESA}/api/v1/accounts/${A.accountId}/equipment`, { clientEventId: randomUUID(), type: "router", hostname: "PC-CAJA", serial: `RT-${stamp}`, ...site });
  A.devices = ["TEST-LAP-01", "PC-CAJA"];
  const eq = await portal(MESA, "/equipment", A);
  const items = listOf(eq.body);
  check(eq.status === 200 && items.length === 2, `mesa /portal/equipment → 2 equipos (HTTP ${eq.status}, ${items.length})`, 5);
  check(items.every((e) => (e.source ?? "manual") === "manual"), "todos del registro manual (no hay equipos del RMM)", 5);
  check(items.every((e) => !("assetId" in e) && !("lastSeenAt" in e)), "sin datos técnicos en vivo (assetId, lastSeenAt): son de Vijor NetOps", 5);
  say(`${items.map((e) => `${e.hostname} (${e.typeLabel ?? e.type}, ${e.source ?? "manual"})`).join(" · ")} · el estado técnico (respaldos, conexión) lo muestra Vijor NetOps`);
});

await runStep(6, "Microsoft 365: alta, baja y fallas — adaptador de Graph simulado, contraseña una sola vez, ticket en la cola", async () => {
  need(A.accountId, "la cuenta A");
  const msTenantId = randomUUID();
  const domain = `demo5-${stamp}.onmicrosoft.com`;
  A.domain = domain;
  const skus = await get(`${CLIENTES}/api/v1/accounts/${A.accountId}/m365/skus?msTenantId=${msTenantId}`);
  const sku = need(listOf(skus)[0], "un SKU del directorio simulado");
  await put(`${CLIENTES}/api/v1/accounts/${A.accountId}/m365`, { msTenantId, domain, defaultSkuId: sku.skuId, portalChangesEnabled: true });
  const view0 = (await portal(CLIENTES, "/m365", A)).body;
  check(view0?.linked === true && view0?.available === true, `directorio ${domain} enlazado y disponible (${sku.name ?? sku.skuPartNumber}, ${sku.total} licencias)`, 6);
  const alta = async (alias, rid = randomUUID()) => ({ rid, r: await portal(CLIENTES, "/m365/users", A, { method: "POST", body: { clientRequestId: rid, firstName: "Ana", lastName: "Demo", alias } }) });
  const { rid, r: ana } = await alta("ana.demo");
  const pw = ana.body?.temporaryPassword;
  check(ana.status === 201 && ana.body?.change?.status === "aplicado" && typeof pw === "string" && pw.length >= 12, `alta ana.demo → 201 aplicado con contraseña temporal (HTTP ${ana.status} ${ana.body?.change?.status ?? detail(ana.body)})`, 6);
  const upn = `ana.demo@${domain}`;
  const view1 = (await portal(CLIENTES, "/m365", A)).body;
  check(view1?.licensedUsers === (view0?.licensedUsers ?? 0) + 1, `usuarios con licencia ${view0?.licensedUsers} → ${view1?.licensedUsers}`, 6);
  const replay = await portal(CLIENTES, "/m365/users", A, { method: "POST", body: { clientRequestId: rid, firstName: "Ana", lastName: "Demo", alias: "ana.demo" } });
  check(replay.ok && replay.body?.change?.id === ana.body?.change?.id && replay.body?.replayed === true && replay.body?.temporaryPassword === undefined, "la repetición devuelve el mismo cambio, replayed true y sin contraseña", 6);
  if (pw) {
    const ev = await waitFor(async () => {
      const rows = listOf(await outbox(CLIENTES, "clientes.microsoft.usuario_cambiado.v1")).filter((x) => x.payload?.accountId === A.accountId);
      return rows.length > 0 ? rows : undefined;
    });
    check(ev && !JSON.stringify(ev).includes(pw), "la contraseña no está en el outbox de clientes (clientes.microsoft.usuario_cambiado)", 6);
  }
  const m365Ticket = async (subject, status) =>
    waitFor(async () => {
      const t = (await ticketsOf(A.accountId)).find((x) => x.subject === subject);
      if (!t) return undefined;
      const d = await get(`${MESA}/api/v1/tickets/${t.id}`);
      return !status || d.status === status ? d : undefined;
    }, 30);
  const tAna = await m365Ticket(`Microsoft 365: alta de ${upn}`, "resuelto");
  check(tAna?.resolutionCode === "aplicado_automatico", `ticket ${tAna?.number ?? "—"} resuelto con aplicado_automatico (es ${tAna?.status ?? "—"}/${tAna?.resolutionCode ?? "—"})`, 6);
  if (pw && tAna) check(!JSON.stringify(tAna).includes(pw), "la contraseña no está en el ticket de mesa", 6);
  const userId = ana.body?.user?.id;
  const baja = await portal(CLIENTES, `/m365/users/${userId}/disable`, A, { method: "POST", body: { clientRequestId: randomUUID() } });
  check(baja.ok && baja.body?.change?.status === "aplicado", `baja de ${upn} → aplicado (HTTP ${baja.status} ${baja.body?.change?.status ?? detail(baja.body)})`, 6);
  const view2 = (await portal(CLIENTES, "/m365", A)).body;
  check(view2?.licensedUsers === view1?.licensedUsers - 1, `usuarios con licencia ${view1?.licensedUsers} → ${view2?.licensedUsers}`, 6);
  const { r: own } = await alta("propia.demo");
  const ownUpn = `propia.demo@${domain}`;
  const self = await portal(CLIENTES, `/m365/users/${own.body?.user?.id}/disable`, A, { method: "POST", body: { clientRequestId: randomUUID() }, email: ownUpn });
  check(self.status === 409 && errCode(self.body) === "m365_no_puedes_darte_de_baja", `darte de baja a ti mismo → 409 (HTTP ${self.status} ${errCode(self.body) ?? ""})`, 6);
  const { r: jefe } = await alta("jefe.demo");
  const jefeUpn = `jefe.demo@${domain}`;
  await put(`${CLIENTES}/api/v1/accounts/${A.accountId}/m365/protected`, { upns: [jefeUpn] });
  const prot = await portal(CLIENTES, `/m365/users/${jefe.body?.user?.id}/disable`, A, { method: "POST", body: { clientRequestId: randomUUID() } });
  check(prot.status === 409 && errCode(prot.body) === "m365_usuario_protegido", `baja de un usuario protegido → 409 m365_usuario_protegido (HTTP ${prot.status} ${errCode(prot.body) ?? ""})`, 6);
  const { r: falla } = await alta("falla-demo");
  check(falla.status === 201 && falla.body?.change?.status === "fallido" && falla.body?.change?.errorCode === "m365_no_disponible" && falla.body?.temporaryPassword === undefined, `alias falla-demo → 201 fallido m365_no_disponible (HTTP ${falla.status} ${falla.body?.change?.status ?? detail(falla.body)} ${falla.body?.change?.errorCode ?? ""})`, 6);
  const tFalla = await m365Ticket(`Microsoft 365: alta de falla-demo@${domain}`);
  check(tFalla && tFalla.status === "nuevo", `ticket abierto ${tFalla?.number ?? "—"} para el equipo (estado ${tFalla?.status ?? "—"})`, 6);
  if (tFalla) {
    const q = await waitFor(async () => ((await accountMsgs(A.accountId, "ticket_abierto", { ticketId: tFalla.id })).length > 0 ? true : undefined));
    check(q, "ticket_abierto en cola para el cliente", 6);
  }
  const view3 = (await portal(CLIENTES, "/m365", A)).body;
  const st = await get(`${CLIENTES}/api/v1/status`);
  check(st.graphMode === "simulated", `clientes /status.graphMode sigue simulated (es ${st.graphMode})`, 6);
  say(`alta y baja de ${upn} · ${ownUpn} no puede darse de baja · ${jefeUpn} protegido · falla-demo → ticket ${tFalla?.number ?? "—"} · usuarios con licencia ${view3?.licensedUsers ?? "—"} · licencias usadas ${view3?.licences?.consumed ?? "—"}/${view3?.licences?.total ?? "—"}`);
});

await runStep(7, "Bitácora de accesos — lecturas del personal (una fila cada 10 min), sesión remota, cambios de Microsoft 365", async () => {
  need(A.accountId && A.ticket && A.invoice, "la cuenta, el ticket y la factura de A");
  const since = Date.now() - 2000;
  for (let i = 0; i < 2; i++) {
    await get(`${CLIENTES}/api/v1/accounts/${A.accountId}`);
    await get(`${MESA}/api/v1/tickets/${A.ticket.id}`);
    await get(`${FACT}/api/v1/invoices/${A.invoice.id}`);
  }
  // Phase 8: the remote session is audited by Vijor NetOps (access.recorded) and reaches reportes through integraciones
  const agent = { hostname: need(A.devices?.[1], "un equipo de A (paso 5)") };
  const accessId = `demo5-${stamp}`;
  const ses = await netops("access", { accountId: A.accountId, technician: "tecnico-demo", technicianName: "Técnico Demo", device: agent.hostname, action: "remote_session", id: accessId });
  check(ses.status === 200 && ses.body?.status === "procesado", `sesión remota de NetOps procesada en integraciones (${ses.body?.status ?? detail(ses.body)})`, 7);
  const pub = await waitFor(async () => listOf(await outbox(INTEGRACIONES, "integraciones.acceso.registrado.v1")).find((r) => r.payload?.accountId === A.accountId && r.payload?.accessId === `netops:${accessId}`));
  check(pub?.payload?.action === "sesion_remota", `integraciones.acceso.registrado {sesion_remota} en el outbox (${pub?.payload?.action ?? "—"})`, 7);
  const staffKey = (r) => `${r.resource}|${r.resourceLabel ?? "-"}`;
  const vijor = need(
    await waitFor(async () => {
      const rows = await accessLog(A, "vijor");
      const has = (res) => rows.some((r) => r.source === "consulta" && r.actor?.kind === "staff" && r.resource === res);
      return has("cuenta") && has("ticket") && has("factura") && rows.some((r) => r.source === "sesion_remota") ? rows : undefined;
    }, 60),
    "las filas del personal y la sesión remota en la bitácora (60 s)",
  );
  const recent = vijor.filter((r) => r.source === "consulta" && r.actor?.kind === "staff" && ms(r.at) >= since);
  const counts = new Map();
  for (const r of recent) counts.set(staffKey(r), (counts.get(staffKey(r)) ?? 0) + 1);
  check([...counts.values()].every((n) => n <= 1), `una fila por recurso pese a las lecturas repetidas (${[...counts.entries()].map(([k, n]) => `${k}×${n}`).join(", ") || "todas ya registradas en los últimos 10 min"})`, 7);
  check(vijor.some((r) => r.resource === "ticket" && r.resourceLabel === A.ticket.number), `fila del ticket ${A.ticket.number}`, 7);
  check(vijor.some((r) => r.resource === "factura" && r.resourceLabel === A.invoice.number), `fila de la factura ${A.invoice.number}`, 7);
  const remote = vijor.find((r) => r.source === "sesion_remota");
  check(remote && (remote.detail?.hostname === agent.hostname || remote.resourceLabel === agent.hostname), `sesión remota en ${agent.hostname} (${remote?.actor?.name ?? "—"})`, 7);
  const all = await accessLog(A, "todos");
  check(all.filter((r) => r.source === "m365").length >= 3, `cambios de Microsoft 365 en la bitácora (${all.filter((r) => r.source === "m365").length})`, 7);
  const team = await accessLog(A, "equipo");
  check(team.length > 0 && team.every((r) => r.actor?.kind === "cliente") && team.some((r) => r.actor?.app === "portal"), `«Tu equipo»: ${team.length} accesos propios desde el portal`, 7);
  const ids = new Set(all.map((r) => r.id));
  const bLog = await accessLog(B, "todos");
  check(bLog.every((r) => !ids.has(r.id)), `la bitácora de B (${bLog.length} filas) no tiene filas de A`, 7);
  S.accessRows = all.length;
  say(`Vijor Networks: ${vijor.length} filas (consultas ${vijor.filter((r) => r.source === "consulta").length}, sesiones ${vijor.filter((r) => r.source === "sesion_remota").length}) · tu equipo: ${team.length} · Microsoft 365: ${all.filter((r) => r.source === "m365").length}`);
});

await runStep(8, "Actividad del mes — aviso técnico de Vijor NetOps, visita con llegada y salida, informe técnico de NetOps publicado", async () => {
  need(A.accountId && A.devices?.length === 2, "la cuenta A y sus equipos (paso 5)");
  // Phase 8: a NetOps notice (ticket.requested → mesa ticket channel monitor) resolved by NetOps, instead of an RMM alert
  const tk = await netops("tickets", { accountId: A.accountId, kind: "device_alert", severity: "critical", title: "SRV-INVENTARIO dejó de reportar (demo Fase 5)" });
  check(tk.status === 200 && tk.body?.status === "procesado" && tk.body?.ticketId, `aviso técnico de NetOps → ticket (${tk.body?.status ?? detail(tk.body)})`, 8);
  if (tk.body?.externalId) {
    const t = await waitFor(() => get(`${MESA}/api/v1/tickets/${tk.body.ticketId}`));
    check(t?.channel === "monitor" && t?.kind === "alerta_rmm", `ticket monitor · alerta técnica (es ${t?.channel}/${t?.kind})`, 8);
    await netops(`tickets/${encodeURIComponent(tk.body.externalId)}/resolve`, { cause: "El servidor volvió a reportar" });
  }
  // NetOps publishes its technical report of the month: the commercial report links it (D9)
  const rep = await netops("reports", { accountId: A.accountId, period: P0 });
  check(rep.status === 200 && rep.body?.url, `informe técnico de NetOps de ${P0} publicado (${rep.body?.status ?? detail(rep.body)})`, 8);
  S.technicalUrl = rep.body?.url;
  const seed = await post(`${MESA}/api/v1/dev/visits/seed`, { accountId: A.accountId, address: "Calle 50, San Francisco, Panamá" });
  const at = new Date().toISOString();
  const cin = await call("POST", `${MESA}/api/v1/visits/${seed.visitId}/checkin`, { clientEventId: randomUUID(), at, sentAt: at, geo: { lat: 8.9824, lng: -79.5199, accuracyM: 12 } });
  check(cin.ok, `llegada del técnico (HTTP ${cin.status} ${cin.ok ? cin.body?.status : detail(cin.body)})`, 8);
  const outAt = new Date().toISOString();
  const out = await call("POST", `${MESA}/api/v1/visits/${seed.visitId}/checkout`, { clientEventId: randomUUID(), at: outAt, sentAt: outAt, summary: "Se revisó el servidor de inventario." });
  check(out.ok && out.body?.status === "hecha", `salida → visita hecha (HTTP ${out.status} ${out.body?.status ?? detail(out.body)})`, 8);
  S.visitId = seed.visitId;
  const model = await waitFor(async () => {
    const m = await preview(A.accountId, P0);
    return m.version === 2 &&
      m.tickets?.opened >= 2 &&
      m.visits?.done === 1 &&
      m.technical?.netopsTickets === 1 &&
      m.technical?.report?.url === S.technicalUrl &&
      m.invoices?.issued?.length === 1 &&
      m.devices?.managed >= 2
      ? m
      : undefined;
  }, 60);
  const last = model ?? (await attempt(8, "vista previa", () => preview(A.accountId, P0)));
  check(
    model,
    `vista previa v2 de ${P0}: tickets ${last?.tickets?.opened} (≥ 2), visitas ${last?.visits?.done} (1), avisos de NetOps ${last?.technical?.netopsTickets} (1), informe técnico ${last?.technical?.report?.url ? "enlazado" : "sin enlace"}, facturas ${last?.invoices?.issued?.length} (1), equipos ${last?.devices?.managed} (≥ 2)`,
    8,
  );
  check(!last?.alerts && !last?.backups, "el modelo comercial ya no tiene secciones de alertas ni respaldos", 8);
  S.preview = model;
  if (model) say(`vista previa ${model.periodLabel}: ${model.tickets.opened} tickets, ${model.visits.done} visita, ${model.technical.netopsTickets} aviso técnico de NetOps, ${model.devices.managed} equipos registrados, saldo $${model.invoices.balanceDue} · informe técnico: ${model.technical.report.url}`);
});

await runStep(9, "Reporte del mes, el día 1 a las 8:00 — PDF, WhatsApp y correo, enlace con token", async () => {
  need(A.accountId && S.preview, "la vista previa del paso 8");
  const res = await runReportsReady(DUE_P0, A.accountId);
  check(res.due?.period === P0 && res.due?.late === false, `vence el reporte de ${P0} el ${pa(res.due?.dueAt)} (late ${res.due?.late})`, 9);
  check(res.generated?.length === 1, `generado 1 reporte (generated ${JSON.stringify(res.generated ?? [])}, failed ${JSON.stringify(res.failed ?? [])}, skipped ${fmtSkipped(res)})`, 9);
  const reportId = need(res.generated?.[0], "el id del reporte");
  A.reportId = reportId;
  const row = (await reportsOf(A.accountId)).find((r) => r.id === reportId);
  check(row?.status === "generado" && row?.late === false && row?.period === P0, `fila ${row?.period ?? "—"} ${row?.status ?? "—"}, late ${row?.late}`, 9);
  const ev = need(await waitFor(async () => (await outboxRows(REPORTES, "reportes.reporte_mensual.generado.v1", (p) => p.reportId === reportId))[0]), "reportes.reporte_mensual.generado");
  const p = ev.payload;
  const pdf = await pdfOk(`${REPORTES}/api/v1/reports/${reportId}/pdf`);
  check(pdf.ok && pdf.sha256 === p.sha256, `PDF %PDF (${pdf.size} bytes), sha256 = el guardado (${pdf.sha256.slice(0, 12)}… / ${String(p.sha256).slice(0, 12)}…)`, 9);
  const want = S.preview.summary;
  const keys = ["ticketsOpened", "ticketsResolved", "visitsDone", "criticalAlerts", "invoicesIssued", "devicesManaged", "backupOkPercent"];
  const diff = keys.filter((k) => p.summary?.[k] !== want?.[k]);
  check(diff.length === 0, `el resumen del evento = la vista previa del paso 8 (${diff.length ? diff.map((k) => `${k} ${p.summary?.[k]}≠${want?.[k]}`).join(", ") : keys.join(", ")})`, 9);
  const invs = await invoicesOf(A.accountId);
  const balanceC = invs.reduce((a, i) => a + cents(i.balance), 0);
  check(cents(p.summary?.balanceDue) === balanceC, `balanceDue $${amountOf(p.summary?.balanceDue)} = saldo de facturacion $${fromCents(balanceC)}`, 9);
  const genDay = isoDatePa(DUE_P0);
  const overdueC = invs.filter((i) => (i.dueDate ?? (i.dueAt ? dueDateOf(i.dueAt) : genDay)) < genDay).reduce((a, i) => a + cents(i.balance), 0);
  check(cents(p.summary?.overdueBalance) === overdueC && overdueC <= balanceC, `overdueBalance $${amountOf(p.summary?.overdueBalance)} = saldo con vencimiento antes del ${genDay} ($${fromCents(overdueC)})`, 9);
  const sent = await waitFor(async () => {
    const rows = await accountMsgs(A.accountId, "reporte_mensual", { reportId });
    return bothChannels(rows) && rows.every((m) => SENT.has(m.status)) ? rows : undefined;
  }, 45);
  check(sent && sent.length === 2, `reporte_mensual por WhatsApp y correo, enviado (${(sent ?? []).map((m) => `${m.channel} ${m.status}`).join(", ") || "—"})`, 9);
  // Phase 8: the event links the NetOps technical report; the e-mail (template v2) carries it, the WhatsApp row stays
  // the Meta-approved v1 until vijor_reporte_mensual_v2 is approved (critique M5)
  check(p.technicalReport?.url === S.technicalUrl && p.technicalReport?.period === P0, `el evento enlaza el informe técnico de NetOps (${p.technicalReport?.url ?? "—"})`, 9);
  const mail = (sent ?? []).find((m) => m.channel === "email");
  const wa = (sent ?? []).find((m) => m.channel === "whatsapp");
  check(
    String(mail?.body ?? "").includes(`Informe técnico del mes (equipos, respaldos y enlaces): ${S.technicalUrl}`) && !String(mail?.body ?? "").includes("Respaldos al día"),
    "el correo (v2) trae el enlace al informe técnico y ya no habla de respaldos al día",
    9,
  );
  check(String(wa?.body ?? "").includes("con tus tickets, visitas, alertas, respaldos, equipos y facturas"), "el WhatsApp sigue con la plantilla v1 aprobada por Meta", 9);
  const marked = await waitFor(async () => {
    const r = (await reportsOf(A.accountId)).find((x) => x.id === reportId);
    return r?.deliveredWhatsappAt && r?.deliveredEmailAt ? r : undefined;
  }, 30);
  check(marked, "reportes marcó la entrega por WhatsApp y por correo", 9);
  const token = /[?&]token=([0-9a-f]{48})/.exec(p.link?.url ?? "")?.[1];
  check(token && new URL(p.link.url).pathname === `/r/${reportId}`, `enlace del mensaje ${String(p.link?.url ?? "—").replace(/token=[0-9a-f]+/, "token=…")} (vence ${pa(p.link?.expiresAt)})`, 9);
  if (token) {
    const pub = await pdfOk(`${REPORTES}/api/v1/public/reports/${reportId}/pdf?token=${token}`);
    check(pub.ok, `descarga con el token → %PDF (HTTP ${pub.status})`, 9);
    const wrong = await call("GET", `${REPORTES}/api/v1/public/reports/${reportId}/pdf?token=${randomBytes(24).toString("hex")}`);
    check(wrong.status === 404, `token equivocado → 404 (HTTP ${wrong.status})`, 9);
  }
  A.periodLabel = p.periodLabel;
  say(`reporte de ${p.periodLabel} · ${p.summary.ticketsResolved} tickets atendidos · respuesta a tiempo ${p.summary.slaMetPercent ?? "—"} % · saldo vencido $${amountOf(p.summary.overdueBalance)} · "${firstLine(sent?.find((m) => m.channel === "whatsapp")?.body)}"`);
});

await runStep(10, "Una sola vez por cuenta y mes — repetir el día 1, 7:59 a. m., la cuenta B y el aislamiento del PDF", async () => {
  need(A.reportId && B.accountId, "el reporte de A (paso 9)");
  const again = await runReportsReady(DUE_P0, A.accountId);
  check((again.generated ?? []).length === 0 && skippedReasons(again).includes("ya_generado"), `repetir el día 1 → nada nuevo, ya_generado (generated ${JSON.stringify(again.generated ?? [])}, skipped ${fmtSkipped(again)})`, 10);
  const rows = (await reportsOf(A.accountId)).filter((r) => r.period === P0);
  check(rows.length === 1 && rows[0].id === A.reportId, `una sola fila de ${P0} para A (hay ${rows.length})`, 10);
  await sleep(2000);
  const sentRows = await accountMsgs(A.accountId, "reporte_mensual", { reportId: A.reportId });
  check(sentRows.length === 2, `siguen 2 mensajes (hay ${sentRows.length})`, 10);
  const early = await runReports(DUE_P0 - MIN, A.accountId);
  check(early.due === null, `el día 1 a las 7:59 a. m. no vence nada (due ${JSON.stringify(early.due)})`, 10);
  const b = await runReportsReady(DUE_P0, B.accountId);
  check((b.generated ?? []).length === 1, `B genera su reporte (generated ${(b.generated ?? []).length}, skipped ${fmtSkipped(b)})`, 10);
  B.reportId = b.generated?.[0];
  const aAfter = (await reportsOf(A.accountId)).filter((r) => r.period === P0);
  check(aAfter.length === 1 && aAfter[0].id === A.reportId, "A sigue con su único reporte", 10);
  const list = await portal(REPORTES, "/reports", A);
  check(list.ok && listOf(list.body).some((r) => r.id === A.reportId), "A ve su reporte en /portal/reports", 10);
  const own = await pdfOk(`${REPORTES}/api/v1/portal/reports/${A.reportId}/pdf`, as(A));
  check(own.ok, `A descarga su PDF desde el portal (HTTP ${own.status})`, 10);
  const cross = await portal(REPORTES, `/reports/${A.reportId}/pdf`, B);
  check(cross.status === 404, `B pidiendo el PDF de A → 404 (HTTP ${cross.status})`, 10);
  say(`A: 1 reporte y 2 mensajes · 7:59 a. m. sin vencimiento · B: reporte …${B.reportId?.slice(-8) ?? "—"} · el PDF de A es invisible para B`);
});

await runStep(11, "Falla del reporte avisa al equipo — cuenta C, render forzado a fallar, reintentos 5/15/30/60 min", async () => {
  const password = randomBytes(18).toString("base64url");
  const fx = await post(`${CLIENTES}/api/v1/dev/fixtures/portal`, { company: C.company, email: C.email, password });
  C.accountId = need(fx.accountId, "la cuenta C del fixture del portal");
  const ready = await waitFor(() => preview(C.accountId, PREV), 45);
  check(ready?.account?.accountId === C.accountId, `reportes conoce C y su contrato del mes anterior (${PREV})`, 11);
  const delays = [0, 5, 15, 30, 60, 60, 60, 60];
  let at = DUE_PREV;
  let row;
  const tries = [];
  for (const d of delays) {
    at += d * MIN + (d > 0 ? MIN : 0);
    const r = await runReportsReady(at, C.accountId, { simulateFailure: true });
    row = (await reportsOf(C.accountId)).find((x) => x.period === PREV);
    const why = skippedReasons(r).filter((x) => x !== "fallido");
    tries.push(`${new Date(at - PA).toISOString().slice(11, 16)} → ${row?.status ?? "—"}/${row?.attempts ?? 0}${(r.failed ?? []).length ? " falló" : ""}${why.length ? ` (${why.join(", ")})` : ""}`);
    if (why.includes("sin_contrato_en_el_periodo") || why.includes("reportes_desactivados")) break;
    if (row?.status === "fallido") break;
  }
  say(`intentos (hora de Panamá → estado/intentos): ${tries.join(" · ")}`);
  check(row?.status === "fallido" && row?.attempts >= 5, `reporte de ${PREV} de C fallido tras ${row?.attempts ?? 0} intentos`, 11);
  if (row?.id) {
    const ev = await waitFor(async () => (await outboxRows(REPORTES, "reportes.reporte_mensual.fallido.v1", (p) => p.reportId === row.id))[0]);
    check(ev && ev.payload.attempts >= 5, `reportes.reporte_mensual.fallido (attempts ${ev?.payload?.attempts ?? "—"})`, 11);
    const alerts = await waitFor(async () => {
      const xs = await internalMsgs("reporte_mensual_fallido", C.company);
      return xs.length > 0 ? xs : undefined;
    }, 45);
    check(alerts, `alerta interna reporte_mensual_fallido en cola (${(alerts ?? []).map((m) => m.channel).join(", ") || "—"})`, 11);
    if (alerts) say(`"${firstLine(alerts[0].body)}"`);
  }
});

await runStep(12, "Promesas: solo se publica lo probado — PUT /flags/reporte_mensual si los pasos 9 y 10 pasaron", async () => {
  const before = S.flagsBefore ?? new Map();
  const ok = REPORT_PROOFS.every(passed);
  if (ok) {
    await put(`${CATALOGO}/api/v1/flags/${REPORT_FLAG}`, { implemented: true });
    say(`${REPORT_FLAG}: ON (pasos ${REPORT_PROOFS.join(" y ")} pasaron en esta corrida)`);
  } else say(`${REPORT_FLAG}: ${before.get(REPORT_FLAG) ? "sigue ON (la demo nunca apaga un flag)" : "sigue OFF"} — fallaron ${REPORT_PROOFS.filter((p) => !passed(p)).join(", ")}`);
  const state = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
  check(state.get(REPORT_FLAG) === (ok || before.get(REPORT_FLAG) === true), `${REPORT_FLAG} = ${state.get(REPORT_FLAG)}`, 12);
  say(`${REPORT_FLAG} fuera de dev: el ERP lo bloquea con "${REPORT_LOCK_OUTSIDE_DEV}" mientras WhatsApp, correo o la integración con Vijor NetOps (informe técnico) sigan simulados`);
  for (const [k, reason] of OFF_FLAGS) {
    check(state.get(k) === false && before.get(k) === state.get(k), `${k} sigue OFF (${state.get(k)})`, 12);
    say(`${k}: OFF — fuera de dev: "${reason}"`);
  }
  for (const k of PHASE4_FLAGS) check(state.get(k) === before.get(k), `${k} sin cambios (${state.get(k)})`, 12);
  say(`flags: ${[REPORT_FLAG, ...OFF_FLAGS.map(([k]) => k), ...PHASE4_FLAGS].map((k) => `${k}=${state.get(k)}`).join(" ")}`);
});

await runStep(13, "Limpieza — contratos cancelados, tickets resueltos; retenciones quedan; DLQ", async () => {
  for (const X of [A, B, C].filter((x) => x.accountId)) {
    const open = (await attempt(13, `tickets abiertos de ${X.tag}`, () => get(`${MESA}/api/v1/tickets?accountId=${X.accountId}&open=true&limit=50`))) ?? [];
    for (const t of listOf(open)) {
      await attempt(13, `resolver ${t.number}`, async () => {
        const r = await call("POST", `${MESA}/api/v1/tickets/${t.id}/resolve`, { resolutionCode: "no_procede", note: "fin de la demo" });
        check(r.ok || r.status === 409, `resolver ${t.number}: HTTP ${r.status} ${detail(r.body)}`, 13);
      });
    }
    const contracts = (await attempt(13, `contratos de ${X.tag}`, async () => (await get(`${CLIENTES}/api/v1/accounts/${X.accountId}`)).contracts)) ?? [];
    for (const c of contracts.filter((x) => x.status !== "cancelado")) {
      await attempt(13, `cancelar ${c.number ?? c.id}`, async () => {
        const r = await call("POST", `${CLIENTES}/api/v1/contracts/${c.id}/cancel`, { reason: "fin de la demo" });
        check(r.ok || r.status === 409, `cancelar ${c.number ?? c.id}: HTTP ${r.status} ${detail(r.body)}`, 13);
      });
    }
    const after = (await attempt(13, `contratos de ${X.tag}`, async () => (await get(`${CLIENTES}/api/v1/accounts/${X.accountId}`)).contracts)) ?? [];
    check(after.every((c) => c.status === "cancelado"), `${X.tag}: todos los contratos cancelados`, 13);
  }
  say(`retenciones "${HOLD_PREFIX}" en facturacion y reportes se mantienen (un prefijo retenido nunca se reporta solo)`);
  await sleep(3000);
  const dlqAfter = await dlqCounts(jsm);
  S.grown = DLQ_SUBJECTS.filter((s) => dlqAfter[s] > dlqBefore[s]);
  for (const s of S.grown) check(false, `${s}: ${dlqBefore[s]} → ${dlqAfter[s]} mensajes (revisa /tmp/${s.slice(4)}.log)`, 13);
  if (S.grown.length === 0) say(`DLQ sin mensajes nuevos (${fmtCounts(dlqAfter)})`);
});

await nc.close().catch(() => undefined);
const verified = Array.from({ length: TOTAL_STEPS }, (_, i) => i).filter(passed).length;
if (failures.size > 0) {
  console.log("\nPasos con fallas:");
  for (const [n, labels] of [...failures.entries()]) for (const label of labels) console.log(`   [${n}] ${label}`);
}
console.log(`\nFase 5: ${verified}/${TOTAL_STEPS} pasos verificados${(S.grown ?? []).length > 0 ? " · la DLQ creció" : ""}.\n`);
process.exit(verified === TOTAL_STEPS && (S.grown ?? []).length === 0 ? 0 : 1);
