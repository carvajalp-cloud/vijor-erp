#!/usr/bin/env node
// Guided demo of Phase 4 — Facturación + cobros (CONTRACT §13, revision 2). Two TEST accounts walk through simulated
// months: A (Negocio 17 users + Conecta 1 sede) gets its payment method, a prorated first invoice with the combo,
// a failed first charge and its retry, counted users, an accepted extra visit and SLA credits on month 1, four
// rejected charges, the 3/7/15-day reminders, the suspension honoured by mesa/integraciones/notificaciones, a Yappy
// payment that reactivates it, the end of Conecta (combo gone), and an early termination; C (Básico 5 users) cancels
// inside the first-month guarantee. Every billing action is POST facturacion /dev/billing/run {at, accountId}; money
// is checked in integer cents (half-up) from the contract's price_terms, never from the catalogue.
// Needs: stack up (core + auth + pdf); catalogo 3010, ventas 3011, clientes 3012, mesa 3013, integraciones 3014,
// notificaciones 3015 and facturacion 3016 with AUTH_DISABLED=true (dev), every mode simulated; web 3100.
// Phase 8 (ADR-0016): counted users come from Vijor NetOps' monthly usage (integraciones dev simulator, devicesCounted)
// instead of the retired RMM device count; a NetOps notice for a suspended account is discarded (step 7).
// Exit code: 0 = 15/15 steps verified and no new dead letters; 1 = a check failed or VIJOR_DLQ grew; 2 = a
// precondition of step [0] failed (nothing was created).
import { randomUUID } from "node:crypto";

import { connect } from "nats";

const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const CLIENTES = process.env.CLIENTES_URL ?? "http://localhost:3012";
const MESA = process.env.MESA_URL ?? "http://localhost:3013";
const INTEGRACIONES = process.env.INTEGRACIONES_URL ?? "http://localhost:3014";
const NOTIF = process.env.NOTIFICACIONES_URL ?? "http://localhost:3015";
const FACT = process.env.FACTURACION_URL ?? "http://localhost:3016";
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
const REVALIDATE_SECONDS = Number(process.env.REVALIDATE_SECONDS ?? 300) || 300;
const AUTH = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};
const USER_AGENT = "VijorDemoP4/1.0 (pnpm demo:phase4)";
/** Card fee of the simulated gateway (services/facturacion/.env.example; P21): percent and fixed part. */
const CARD_FEE_PERCENT = process.env.CARD_FEE_PERCENT ?? "3.50";
const CARD_FEE_FIXED = process.env.CARD_FEE_FIXED ?? "0.50";
const HOLD_PREFIX = "TEST DEMO4 ";

// ── helpers (copied from amendment-a1.mjs): step, say, call, json, waitFor, check, runStep, attempt, msgs, outbox, DLQ
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const say = (msg) => console.log(`   ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36);

/** fetch with a 30-s timeout; never throws on an HTTP status (the caller decides). */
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
const get = (url) => json(url);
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
    check(
      false,
      err instanceof Skip
        ? `omitido: falta ${err.message}`
        : `error: ${err instanceof Error ? err.message : String(err)}`,
      n,
    );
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
const CHANNEL_LABEL = { whatsapp: "WhatsApp", email: "correo" };
const firstLine = (s) => {
  const line = String(s ?? "").split("\n")[0];
  return line.length > 130 ? `${line.slice(0, 130)}…` : line;
};
const pageText = (html) =>
  String(html ?? "")
    .replace(/<!--.*?-->/gs, "")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/ /g, " ");
const fetchHtml = (path) =>
  fetch(`${WEB}${path}`, { signal: AbortSignal.timeout(30_000) })
    .then((r) => r.text())
    .catch(() => "");
/** Canonical JSON (sorted keys) for deep equality of snapshots. */
const canon = (v) =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );

// ── Panamá time (UTC−5 all year, no DST; same rules as services/facturacion/src/domain/time.ts) ─────────────────
const H = 60 * 60 * 1000;
const DAY = 24 * H;
const MIN = 60 * 1000;
const PA = 5 * H;
const ms = (t) => (t instanceof Date ? t.getTime() : typeof t === "number" ? t : Date.parse(t));
const iso = (t) => new Date(ms(t)).toISOString();
const dayStartPa = (t) => Math.floor((ms(t) - PA) / DAY) * DAY + PA;
const atPa = (t, hh, mm = 0) => dayStartPa(t) + hh * H + mm * MIN;
const isoDatePa = (t) => new Date(ms(t) - PA).toISOString().slice(0, 10);
const periodOf = (t) => isoDatePa(t).slice(0, 7);
const periodStart = (p) => Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1, 1, 5);
const addPeriods = (p, k) => {
  const d = new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1 + k, 1));
  return d.toISOString().slice(0, 7);
};
const daysInPeriod = (p) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).getUTCDate();
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const dateLabel = (t) => {
  const [y, m, d] = isoDatePa(t).split("-");
  return `${Number(d)} de ${MONTHS[Number(m) - 1]} de ${y}`;
};
/** §17 H8: the date people see for an exclusive deadline = Panamá date of (dueAt − 1 ms). */
const dueDateOf = (dueAt) => dayStartPa(ms(dueAt) - 1);
/** Panamá days of `period` with any part inside [from, to) (to null = open). */
function servedDays(period, from, to) {
  const start = periodStart(period);
  let n = 0;
  for (let i = 0; i < daysInPeriod(period); i++) {
    const ds = start + i * DAY;
    if (ds + DAY > ms(from) && (to === null || ds < ms(to))) n++;
  }
  return n;
}
/** Same end-of-month clamp as clientes/domain/lifecycle.ts (UTC calendar). */
function addMonths(t, months) {
  const d = new Date(ms(t));
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.getTime();
}
const fullMonthsBetween = (from, to) => {
  if (ms(to) <= ms(from)) return 0;
  let m = 0;
  while (addMonths(from, m + 1) <= ms(to)) m++;
  return m;
};

// ── money in integer cents, half-up (decimal.js rules of the domain) ─────────────────────────────────────────────
const cents = (x) => {
  const s = String(amountOf(x) ?? "0").trim();
  const neg = s.startsWith("-");
  const [i, f = ""] = s.replace(/^[-+]/, "").split(".");
  const v = Number(i) * 100 + Number((f + "00").slice(0, 2));
  return neg ? -v : v;
};
const fromCents = (c) => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
/** n ÷ d rounded half-up (away from zero for negatives, like ROUND_HALF_UP). */
const roundDiv = (n, d) => (n >= 0 ? Math.floor((2 * n + d) / (2 * d)) : -Math.floor((2 * -n + d) / (2 * d)));
/** "10.00" → 1000 basis points; "0.07" → 700 (rates are fractions, percents are ×100). */
const pctBp = (p) => cents(p);
const rateBp = (r) => Math.round(Number(r) * 10000);
const prorateC = (fullC, served, days) => roundDiv(fullC * served, days);
const comboC = (supportC, percent) => (percent === null || percent === undefined || supportC === 0 ? 0 : roundDiv(supportC * (10000 - pctBp(percent)), 10000) - supportC);
const itbmsC = (taxableC, rate) => roundDiv(taxableC * rateBp(rate), 10000);
/** totals() of §5.6 recomputed from the lines. */
function totalsOf(lines, rate) {
  const pos = lines.filter((l) => cents(l.amount) > 0).reduce((a, l) => a + cents(l.amount), 0);
  const neg = -lines.filter((l) => cents(l.amount) < 0).reduce((a, l) => a + cents(l.amount), 0);
  const taxable = pos - neg;
  const itbms = itbmsC(taxable, rate);
  return { subtotal: pos, discount: neg, taxable, itbms, total: taxable + itbms };
}
const sameTotals = (inv, t) =>
  cents(inv.subtotal) === t.subtotal &&
  cents(inv.discount) === t.discount &&
  cents(inv.itbms) === t.itbms &&
  cents(inv.total) === t.total;
const fmtTotals = (t) => `subtotal ${fromCents(t.subtotal)}, descuento ${fromCents(t.discount)}, ITBMS ${fromCents(t.itbms)}, total ${fromCents(t.total)}`;

// ── service shortcuts ────────────────────────────────────────────────────────────────────────────────────────────
const msgs = (query) => get(`${NOTIF}/api/v1/messages?${query}`);
const outbox = (base, subject) => get(`${base}/api/v1/dev/outbox?subject=${encodeURIComponent(subject)}&limit=100`);
const factOutbox = async (event, pred) => listOf(await outbox(FACT, `facturacion.${event}.v1`)).filter((r) => pred(r.payload ?? {}));
/** POST /dev/billing/run {at, accountId}: the sweep as of a simulated instant, for one account (held accounts included). */
// Answer: { at, stages: { issue, pac, emit, charge, pending, dunning, suspend, reactivate, close, refunds, expireSetups } },
// each a count or "off" / "error"; 409 facturacion_desactivada when BILLING_ENABLED=false (post() throws it).
const bill = async (accountId, at) => {
  const res = await post(`${FACT}/api/v1/dev/billing/run`, { at: iso(at), accountId });
  const failed = Object.entries(res?.stages ?? {}).filter(([, v]) => v === "error").map(([k]) => k);
  if (failed.length) throw new Error(`el barrido al ${pa(at)} falló en: ${failed.join(", ")}`);
  return res;
};
const billing = (accountId) => get(`${FACT}/api/v1/accounts/${accountId}/billing`);
const invoicesOf = async (accountId) => listOf(await get(`${FACT}/api/v1/invoices?accountId=${accountId}&limit=200`));
const invoice = (id) => get(`${FACT}/api/v1/invoices/${id}`);
const creditNotesOf = async (accountId) => listOf(await get(`${FACT}/api/v1/credit-notes?accountId=${accountId}`));
const tokenOf = (url) => /[?&]token=([0-9a-f]+)/.exec(String(url ?? ""))?.[1];
const SETUP_LINK = /\/cobro-automatico\/([0-9a-f-]{36})\?token=([0-9a-f]{48})/;
/** Messages of one template for an account, optionally filtered by a correlation key. */
const accountMsgs = async (acc, code, corr) =>
  listOf(await msgs(`accountId=${acc}&templateCode=${code}&limit=100`)).filter(
    (m) => !corr || Object.entries(corr).every(([k, v]) => m.correlation?.[k] === v),
  );
const bothChannels = (rows) => rows.some((m) => m.channel === "whatsapp") && rows.some((m) => m.channel === "email");
const waitMsgs = (acc, code, corr, tries = 45) =>
  waitFor(async () => {
    const rows = await accountMsgs(acc, code, corr);
    return bothChannels(rows) ? rows : undefined;
  }, tries);
const internalMsgs = async (code, text) =>
  listOf(await msgs(`templateCode=${code}&limit=100`)).filter((m) => String(m.body ?? "").includes(text));
const pdfOk = async (url) => {
  const res = await fetch(url, { headers: AUTH, signal: AbortSignal.timeout(60_000) });
  const bytes = Buffer.from(await res.arrayBuffer());
  return { ok: res.ok && /application\/pdf/.test(res.headers.get("content-type") ?? "") && bytes.subarray(0, 4).toString() === "%PDF", status: res.status, size: bytes.length };
};

const DLQ_SUBJECTS = ["dlq.catalogo", "dlq.ventas", "dlq.clientes", "dlq.mesa", "dlq.integraciones", "dlq.notificaciones", "dlq.facturacion"];
async function dlqCounts(jsm) {
  const info = await jsm.streams.info("VIJOR_DLQ", { subjects_filter: "dlq.>" });
  const subjects = info.state.subjects ?? {};
  return Object.fromEntries(DLQ_SUBJECTS.map((s) => [s, subjects[s] ?? 0]));
}
const fmtCounts = (c) =>
  Object.entries(c)
    .map(([s, n]) => `${s.slice(4)}=${n}`)
    .join(" ");

/** Flags of §0.4 / §11. The first three are switched by step [13] only when their proving steps passed. */
const PROVEN_FLAGS = [
  ["cobro_automatico", [2, 3, 4, 6, 7, 8]],
  ["combo_10", [3, 6, 9]],
  ["garantia_primer_mes", [10]],
];
const OWNER_FLAGS = ["precio_congelado_12m", "salida_por_sla"];
const BILLING_LOCKED = ["cobro_automatico", "garantia_primer_mes", "combo_10", "precio_congelado_12m", "salida_por_sla"];
/**
 * Copy of apps/erp src/lib/flags.ts `billingLock` (CONTRACT §10.1, §17 B5) with its texts `BILLING_UNAVAILABLE`,
 * `LOCK_COBRO`, `LOCK_GARANTIA`, `LOCK_PAC`; the same table is asserted in apps/erp/e2e/facturacion.spec.ts
 * ("billingLock (§10.1 table)"). Keep the three in step. null = the switch may go ON.
 */
const BILLING_FLAGS = ["cobro_automatico", "garantia_primer_mes", "combo_10", "precio_congelado_12m", "salida_por_sla"];
const BILLING_UNAVAILABLE = "Facturación no disponible";
const LOCK_COBRO = "Requiere cobro real por tarjeta y ACH y facturación electrónica real";
const LOCK_GARANTIA = "Requiere cobros y facturación electrónica reales";
const LOCK_PAC = "Requiere facturación electrónica real";
const LOCK_DEV_ENVS = ["dev", "test"];
function billingLock(flag, status) {
  if (!BILLING_FLAGS.includes(flag)) return null;
  if (!status) return BILLING_UNAVAILABLE;
  if (LOCK_DEV_ENVS.includes(status.envName)) return null;
  const gateways = status.gateways ?? [];
  const pacReal = status.billingEnabled && status.pacMode === "real";
  const payReal = pacReal && status.paymentsMode === "real";
  switch (flag) {
    case "cobro_automatico":
      return payReal && gateways.includes("tarjeta") && gateways.includes("ach") ? null : LOCK_COBRO;
    case "garantia_primer_mes":
      return payReal && gateways.length > 0 ? null : LOCK_GARANTIA;
    default:
      // combo_10, precio_congelado_12m, salida_por_sla
      return pacReal ? null : LOCK_PAC;
  }
}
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
const P2 = addPeriods(P0, 2);
const P3 = addPeriods(P0, 3);
const M1 = periodStart(P1) + 7 * H;
const M2 = periodStart(P2) + 7 * H;
const M3 = periodStart(P3) + 7 * H;
const phoneA = "6" + String(T0).slice(-7);
const phoneC = "6" + String(T0 + 7).slice(-7);
const S = { tickets: [], visits: [] };
const A = { tag: "A", company: `${HOLD_PREFIX}A ${stamp}, S.A.`, phone: phoneA, email: `demo4a+${stamp}@vijor.test`, plan: "negocio", users: 17, sites: ["Sede principal"] };
const C = { tag: "C", company: `${HOLD_PREFIX}C ${stamp}, S.A.`, phone: phoneC, email: `demo4c+${stamp}@vijor.test`, plan: "basico", users: 5, sites: [] };

console.log("\nDemo de la Fase 4: facturación y cobros");
console.log(
  "Requisitos: los de pnpm demo:a1 más facturacion (3016) con AUTH_DISABLED=true, ENV_NAME=dev, BILLING_ENABLED=true,\n" +
    "PAYMENTS_MODE=simulated y PAC_MODE=simulated; el orden de arranque P23 ya corrido (republicación del catálogo incluida).",
);
console.log(`Corrida ${stamp} · inicio ${pa(T0)} · meses simulados: ${P0} → ${P1} → ${P2} → ${P3}`);

step(0, "servicios listos, modos simulados, catálogo, flags y cuentas de la demo retenidas — /health/ready ×7 · /status · /dev/billing/hold");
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
];
const notReady = [];
for (const [name, base] of SERVICES) {
  const r = await call("GET", `${base}/health/ready`).catch(() => ({ status: 0 }));
  if (r.status !== 200) notReady.push(`${name} (${r.status || "sin respuesta"})`);
}
for (const [name, base] of [["web", WEB]]) {
  const r = await call("GET", `${base}/`).catch(() => ({ status: 0 }));
  if (r.status !== 200) notReady.push(`${name} (${r.status || "sin respuesta"})`);
}
if (notReady.length > 0) await abort(`servicios sin respuesta: ${notReady.join(", ")}`);
if (isoDatePa(T0) === isoDatePa(periodStart(P1) - 1)) {
  await abort("hoy es el último día del mes en Panamá: el segundo intento de cobro caería en el mes siguiente; corre la demo mañana");
}
let factStatus;
let notifStatus;
let intStatus;
try {
  [factStatus, notifStatus, intStatus] = await Promise.all([get(`${FACT}/api/v1/status`), get(`${NOTIF}/api/v1/status`), get(`${INTEGRACIONES}/api/v1/status`)]);
} catch (err) {
  await abort(`no se pudo leer /status: ${err instanceof Error ? err.message : String(err)}`);
}
if (factStatus.envName !== "dev") await abort(`facturacion no está en dev (envName=${factStatus.envName}): los /dev/* no existen fuera de dev`);
if (factStatus.billingEnabled !== true) await abort("facturacion tiene BILLING_ENABLED=false: no emite, no cobra ni hace cobranza");
if (factStatus.paymentsMode !== "simulated" || factStatus.pacMode !== "simulated") {
  await abort(`facturacion no está en modo simulado (pagos ${factStatus.paymentsMode}, PAC ${factStatus.pacMode}): la demo nunca cobra ni emite de verdad`);
}
if (notifStatus.whatsappMode !== "simulated" || notifStatus.emailMode !== "simulated") {
  await abort(`notificaciones no está en modo simulado (whatsapp=${notifStatus.whatsappMode}, email=${notifStatus.emailMode})`);
}
if (intStatus.mode !== "simulated" || intStatus.devTools !== true) {
  await abort(`integraciones sin el simulador de Vijor NetOps (mode=${intStatus.mode}): /dev/netops/* responde 403 (pasos 5 y 7)`);
}
{
  // Protected read without a bearer: 401 means facturacion runs with AUTH_DISABLED=false and no TOKEN was exported.
  const probe = await call("GET", `${FACT}/api/v1/invoices?limit=1`).catch(() => ({ status: 0 }));
  if (probe.status === 401 || probe.status === 403) {
    await abort(`facturacion pide token (HTTP ${probe.status}): pon AUTH_DISABLED=true en services/facturacion/.env (solo dev) o exporta TOKEN=…`);
  }
}
let jsm;
let dlqBefore;
try {
  nc = await connect({ servers: NATS_URL, name: "demo-phase4" });
  jsm = await nc.jetstreamManager();
  dlqBefore = await dlqCounts(jsm);
} catch (err) {
  await abort(`NATS ${NATS_URL}: ${err instanceof Error ? err.message : String(err)}`);
}
try {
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
  let d = await drift();
  if (d.length > 0) {
    say(`\x1b[33mventas cotiza con otro catálogo (${d.join(", ")}): se republica el catálogo\x1b[0m`);
    await post(`${CATALOGO}/api/v1/admin/republish`);
    d = (await waitFor(async () => ((await drift()).length === 0 ? [] : undefined))) ?? (await drift());
    if (d.length > 0) await abort(`ventas no tomó el catálogo republicado (${d.join(", ")})`);
  } else await post(`${CATALOGO}/api/v1/admin/republish`);
} catch (err) {
  await abort(`no se pudo comparar ni republicar el catálogo: ${err instanceof Error ? err.message : String(err)}`);
}
try {
  S.flagsBefore = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
  const held = await post(`${FACT}/api/v1/dev/billing/hold`, { on: true, companyPrefix: HOLD_PREFIX });
  if (!(held.companyPrefixes ?? []).includes(HOLD_PREFIX)) await abort(`la retención "${HOLD_PREFIX}" no quedó registrada`);
} catch (err) {
  await abort(`no se pudo retener "${HOLD_PREFIX}": ${err instanceof Error ? err.message : String(err)}`);
}
say(`facturacion ${factStatus.envName} · pagos ${factStatus.paymentsMode} (${(factStatus.gateways ?? []).join(", ")}) · PAC ${factStatus.pacMode} · conteo de usuarios ${factStatus.countedUsersBilling ? "sí" : "no"}`);
say(
  `regla combo de catálogo (solo informativa): ${factStatus.comboRule ? `${factStatus.comboRule.percent} % ${factStatus.comboRule.active ? "activa" : "inactiva"}` : "sin regla todavía"} · DLQ previa: ${fmtCounts(dlqBefore)}`,
);
say(`flags: ${[...PROVEN_FLAGS.map(([k]) => k), "usuario_adicional_automatico", ...OWNER_FLAGS].map((k) => `${k}=${S.flagsBefore.get(k)}`).join(" ")}`);
say(`cuentas "${HOLD_PREFIX}…" retenidas: el barrido automático no las toca; solo /dev/billing/run`);
if (!factStatus.comboRule) say("\x1b[33maviso: /status.comboRule vacío (republica el catálogo): es solo informativo, la factura usa la foto del contrato\x1b[0m");
if (!factStatus.countedUsersBilling) say("\x1b[33maviso: BILLING_COUNTED_USERS=false: el paso 6 no tendrá la línea de usuarios contados\x1b[0m");
if (!notifStatus.internalWhatsapp || !notifStatus.internalEmail) say("\x1b[33maviso: NOTIF_INTERNAL_* sin configurar: las alertas internas no se pueden verificar\x1b[0m");

/** quote → accept → OTP → sign (A1 helpers); returns the account, its contracts and the signed snapshot. */
async function signUp(X, n) {
  const lead = await post(`${VENTAS}/api/v1/leads/manual`, {
    name: `Ana Demo ${X.tag} ${stamp}`,
    company: X.company,
    phone: X.phone,
    email: X.email,
    need: X.sites.length > 0 ? "combo" : "soporte",
    users: X.users,
  });
  const quote = await post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, {
    supportPlanCode: X.plan,
    users: X.users,
    ...(X.sites.length > 0 ? { internetSites: X.sites } : {}),
  });
  const sent = await post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
  const q = await get(`${VENTAS}/api/v1/quotes/${quote.id}`);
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
  Object.assign(X, {
    quote: q,
    salesContractId: accepted.contractId,
    contractNumber: contract.number,
    priceTerms: contract.priceTerms ?? q.priceTerms,
    monthlyTotal: amountOf(contract.monthlyTotal ?? q.monthlyTotal),
    accountId: acc.id,
    siteId: full.sites?.[0]?.id,
    supportContractId: full.contracts?.find((c) => c.kind === "soporte")?.id,
    internetContractId: full.contracts?.find((c) => c.kind === "internet")?.id,
  });
  check(X.priceTerms, `${X.tag}: el contrato firmado tiene foto de precios (price_terms)`, n);
  return X;
}
/** The terms facturacion bills from (snapshot only): expected recurring lines of one period. */
function expectedRecurring(X, period, from, to) {
  const t = X.priceTerms;
  const days = daysInPeriod(period);
  const served = servedDays(period, from, to);
  const planC = prorateC(cents(t.supportPlan?.price ?? "0"), served, days);
  const extraUsers = Math.max(0, X.users - (t.supportPlan?.maxUsers ?? 0));
  const usersC = extraUsers > 0 ? prorateC(extraUsers * cents(t.extraUserPrice ?? "0"), served, days) : 0;
  const conectaC = X.sites.length > 0 && t.internetPlan ? X.sites.map(() => prorateC(cents(t.internetPlan.pricePerSite), served, days)) : [];
  const combo = t.comboPercent ? comboC(planC + usersC, t.comboPercent) : 0;
  return { served, days, planC, usersC, conectaC, combo };
}
/** Full-month support fee after the combo (supportFeeBasis of §5.7). */
function supportBasisC(X, comboActive) {
  const t = X.priceTerms;
  const s = cents(t.supportPlan.price) + Math.max(0, X.users - t.supportPlan.maxUsers) * cents(t.extraUserPrice ?? "0");
  return comboActive && t.comboPercent ? s + comboC(s, t.comboPercent) : s;
}
const linesOf = (inv, source, period) => (inv?.lines ?? []).filter((l) => l.source === source && (period === undefined || l.period === period));
const sumC = (lines) => lines.reduce((a, l) => a + cents(l.amount), 0);
/** Registers a payment method through the public setup page and the gateway simulator. */
async function registerMethod(X, behaviour, n, at) {
  let setup;
  if (behaviour === "first") setup = X.setup;
  else {
    const made = await post(`${FACT}/api/v1/accounts/${X.accountId}/payment-setups`, {});
    setup = { id: made.setupId, token: tokenOf(made.url) };
  }
  need(setup?.id && setup?.token, `el enlace de registro de medio de pago de ${X.tag}`);
  const view = await get(`${FACT}/api/v1/public/payment-setups/${setup.id}?token=${setup.token}`);
  const started = await call("POST", `${FACT}/api/v1/public/payment-setups/${setup.id}/start?token=${setup.token}`, { gateway: "tarjeta", consent: true }, { "user-agent": USER_AGENT });
  check(started.ok && started.body?.mode === "simulated" && started.body?.sessionId, `${X.tag}: sesión de prueba de tarjeta (HTTP ${started.status} ${started.ok ? started.body?.mode : detail(started.body)})`, n);
  const b = behaviour === "first" ? X.firstBehaviour : behaviour;
  await post(`${FACT}/api/v1/dev/pagos/sessions/${started.body.sessionId}/complete`, { outcome: "aprobado", behaviour: b, ...(at ? { at: iso(at) } : {}) });
  const methods = need(
    await waitFor(async () => {
      const v = await billing(X.accountId);
      const def = (v.methods ?? []).find((m) => m.isDefault && m.status === "activo");
      return def && def.createdAt && (X.methodIds ?? []).indexOf(def.id) < 0 ? v.methods : undefined;
    }, 20),
    `el medio de pago "${b}" de ${X.tag}`,
  );
  const def = methods.find((m) => m.isDefault && m.status === "activo");
  X.methodIds = [...(X.methodIds ?? []), def.id];
  return { view, method: def };
}
/** clientes dev cancellation as of `at` (§7.2.3), then waits until facturacion consumed it. */
async function cancelAt(X, contractId, at, body) {
  const r = await post(`${CLIENTES}/api/v1/dev/contracts/${contractId}/cancel`, { at: iso(at), reason: "Demo Fase 4", ...body });
  const seen = await waitFor(async () => {
    const v = await billing(X.accountId);
    const comp = v.subscriptions?.flatMap((s) => s.components ?? []).find((c) => c.contractId === contractId);
    return comp?.cancelledAt || comp?.effectiveEndAt || comp?.status === "terminado" ? comp : undefined;
  }, 45);
  return { r, comp: seen };
}
/** Dunning instant of day k after the due date (09:00 Panamá on due date + k; due date = Panamá date of dueAt − 1 ms). */
const dunAt = (dueAt, k) => dueDateOf(dueAt) + k * DAY + 9 * H;

await runStep(1, "contrato A con combo: cotización → aceptación → firma; suscripción en facturacion y enlace de medio de pago", async () => {
  await signUp(A, 1);
  say(`${A.contractNumber}: ${A.company} · Negocio ${A.users} usuarios + Conecta 1 sede · mensualidad firmada $${A.monthlyTotal}`);
  const sub = need(
    await waitFor(async () => {
      const v = await billing(A.accountId);
      const s = v.subscriptions?.[0];
      return v.subscriptions?.length === 1 && s?.components?.length === 2 ? s : undefined;
    }, 60),
    "la suscripción de A en facturacion (60 s)",
  );
  A.subscriptionId = sub.id;
  A.supportComponent = sub.components.find((c) => c.kind === "soporte");
  A.internetComponent = sub.components.find((c) => c.kind === "internet");
  A.startAt = A.supportComponent?.startAt ?? sub.startAt;
  check(sub.status === "activa", `suscripción activa (es ${sub.status})`, 1);
  check(!sub.warning, `sin advertencia (es ${sub.warning ?? "—"})`, 1);
  check(cents(sub.signedMonthlyTotal) === cents(A.monthlyTotal), `mensualidad firmada ${sub.signedMonthlyTotal} = ventas ${A.monthlyTotal}`, 1);
  check(canon(sub.priceTerms) === canon(A.priceTerms), "priceTerms de facturacion = price_terms del contrato de ventas (idénticos)", 1);
  const rows = need(await waitMsgs(A.accountId, "medio_pago_solicitud"), "medio_pago_solicitud por WhatsApp y correo");
  const link = rows.map((m) => SETUP_LINK.exec(m.body ?? "")).find(Boolean);
  A.setup = link ? { id: link[1], token: link[2] } : undefined;
  check(A.setup, "el mensaje trae el enlace /cobro-automatico/<id>?token=", 1);
  check(rows.every((m) => String(m.body).includes("tarjeta o débito a tu cuenta bancaria (ACH)")), 'el mensaje dice "tarjeta o débito a tu cuenta bancaria (ACH)"', 1);
  const view = await get(`${FACT}/api/v1/public/payment-setups/${need(A.setup?.id, "el enlace")}?token=${A.setup.token}`);
  const gws = view.gateways ?? [];
  check(gws.includes("tarjeta") && gws.includes("ach") && !gws.includes("yappy"), `la página ofrece tarjeta y ACH, nunca Yappy (ofrece ${gws.join(", ")})`, 1);
  say(`suscripción ${sub.id.slice(0, 8)}… con ${sub.components.map((c) => `${c.kind} ${c.planCode}`).join(" + ")} · combo ${sub.comboPercent ?? "—"} % de la foto · instalación ${sub.installationWaived ? `sin costo (valor $${sub.installationValue})` : `$${sub.installationValue ?? "0.00"}`}`);
  say(`aviso: "${firstLine(rows[0]?.body)}" · medios ofrecidos: ${gws.join(", ")}`);
});

await runStep(2, "medio de pago: tarjeta de prueba que rechaza el primer cobro de cada factura — /public/payment-setups/:id/start · /dev/pagos/sessions/:id/complete", async () => {
  need(A.setup, "el enlace del paso 1");
  A.firstBehaviour = "rechazar_1";
  const { view, method } = await registerMethod(A, "first", 2);
  check(view.consentText && view.consentVersion, "la página trae el texto de autorización y su versión", 2);
  check(method.gateway === "tarjeta" && method.simulated === true, `medio tarjeta simulado (es ${method.gateway}, simulado ${method.simulated})`, 2);
  check(method.isDefault === true && method.status === "activo", "medio activo y predeterminado", 2);
  const after = await call("GET", `${FACT}/api/v1/public/payment-setups/${A.setup.id}?token=${A.setup.token}`);
  check([404, 410].includes(after.status) || after.body?.status === "completado", `el enlace queda usado (HTTP ${after.status} ${after.body?.status ?? detail(after.body)})`, 2);
  say(`${method.label} · predeterminado · consentimiento "${String(view.consentVersion ?? "—")}" guardado con IP y navegador`);
});

await runStep(3, `primera factura de ${P0}, prorrateada, con combo y el primer cobro rechazado — POST /dev/billing/run`, async () => {
  need(A.methodIds?.length, "el medio de pago (paso 2)");
  A.firstRunAt = Date.now() + MIN;
  const res = await bill(A.accountId, A.firstRunAt);
  say(`barrido al ${pa(A.firstRunAt)}: ${JSON.stringify(res.stages ?? {})}`);
  const list = await invoicesOf(A.accountId);
  check(list.length === 1, `una factura (hay ${list.length})`, 3);
  const inv = await invoice(need(list[0]?.id, "la primera factura"));
  A.inv0 = inv;
  check(["mensual", "alta"].includes(inv.kind) && inv.period === P0, `tipo ${inv.kind}, período ${inv.period}`, 3);
  check(inv.firstInvoice === true, "marcada como primera factura", 3);
  const gu = ms(inv.guaranteeUntil);
  check(Math.abs(gu - (ms(A.startAt) + 30 * DAY)) < MIN, `garantía hasta ${pa(inv.guaranteeUntil)} (inicio + 30 días)`, 3);
  const e = expectedRecurring(A, P0, A.startAt, null);
  const plan = linesOf(inv, "plan", P0);
  const users = linesOf(inv, "usuarios_contratados", P0);
  const conecta = linesOf(inv, "conecta", P0);
  const combo = linesOf(inv, "combo", P0);
  check(plan.length === 1 && cents(plan[0].amount) === e.planC, `plan ${fromCents(e.planC)} (${e.served} de ${e.days} días; es ${plan[0]?.amount})`, 3);
  check(users.length === 1 && cents(users[0].amount) === e.usersC, `usuarios contratados ${fromCents(e.usersC)} (es ${users[0]?.amount})`, 3);
  check(conecta.length === 1 && cents(conecta[0].amount) === e.conectaC[0], `Conecta ${fromCents(e.conectaC[0] ?? 0)} (es ${conecta[0]?.amount})`, 3);
  check(combo.length === 1 && cents(combo[0].amount) === e.combo, `combo ${fromCents(e.combo)} = −${A.priceTerms.comboPercent} % del soporte (es ${combo[0]?.amount})`, 3);
  check(conecta.every((l) => String(l.description).startsWith(A.priceTerms.internetPlan.name)), `la línea de Conecta usa el nombre de la foto "${A.priceTerms.internetPlan.name}"`, 3);
  const inst = linesOf(inv, "instalacion");
  if (A.priceTerms.installationWaived === false && cents(A.priceTerms.installationValue ?? "0") > 0)
    check(inst.length === 1 && cents(inst[0].amount) === cents(A.priceTerms.installationValue), `instalación ${A.priceTerms.installationValue} cobrada (no exonerada)`, 3);
  else check(inst.length === 0, "sin línea de instalación (exonerada por la promoción)", 3);
  const t = totalsOf(inv.lines, inv.itbmsRate);
  check(sameTotals(inv, t), `totales en centavos: ${fmtTotals(t)} (factura ${inv.subtotal}/${inv.discount}/${inv.itbms}/${inv.total})`, 3);
  check(inv.status === "emitida", `estado emitida (es ${inv.status})`, 3);
  check(/^FE-SIM-/.test(inv.cufe ?? "") && inv.pacSimulated === true, `CUFE de prueba ${String(inv.cufe ?? "—").slice(0, 18)}…`, 3);
  const pdf = await pdfOk(`${FACT}/api/v1/invoices/${inv.id}/pdf`);
  check(pdf.ok, `PDF application/pdf (HTTP ${pdf.status}, ${pdf.size} bytes)`, 3);
  const emitted = await waitMsgs(A.accountId, "factura_emitida", { invoiceId: inv.id });
  check(emitted && emitted.every((m) => String(m.body).includes("Documento de prueba sin validez fiscal")), 'factura_emitida (WhatsApp y correo) con "Documento de prueba sin validez fiscal"', 3);
  const rej = (inv.payments ?? []).find((p) => p.attempt === 1);
  check(rej?.status === "rechazado", `intento 1 rechazado (es ${rej?.status ?? "—"})`, 3);
  const ev = await waitFor(async () => (await factOutbox("cobro.fallido", (p) => p.invoiceId === inv.id && p.attempt === 1))[0]);
  check(ev && ev.payload.final === false && ev.payload.nextAttemptAt, "facturacion.cobro.fallido {attempt 1, final false, nextAttemptAt}", 3);
  const failed = await waitFor(async () => {
    const rows = await accountMsgs(A.accountId, "cobro_fallido", { invoiceId: inv.id });
    return rows.length > 0 ? rows : undefined;
  });
  check(failed, "mensaje cobro_fallido al cliente", 3);
  say(`${inv.number} ${inv.kind} ${inv.period}: ${(inv.lines ?? []).map((l) => `${l.source} ${l.amount}`).join(" · ")}`);
  say(`total $${inv.total} (ITBMS ${inv.itbms}) · CUFE ${String(inv.cufe).slice(0, 24)}… · vence ${dateLabel(dueDateOf(inv.dueAt))} · intento 1 rechazado, próximo ${pa(ev?.payload?.nextAttemptAt)}`);
});

await runStep(4, "reintento: el segundo intento se aprueba — POST /dev/billing/run al instante del intento 2", async () => {
  const inv0 = need(A.inv0, "la primera factura (paso 3)");
  const d = await invoice(inv0.id);
  const next = d.charge?.nextChargeAt ?? iso(atPa(A.firstRunAt + DAY, 9));
  check(ms(next) === atPa(A.firstRunAt + DAY, 9), `intento 2 a las 9:00 a. m. del día siguiente (es ${pa(next)})`, 4);
  await bill(A.accountId, next);
  const inv = await invoice(inv0.id);
  A.inv0 = inv;
  const ok = (inv.payments ?? []).find((p) => p.attempt === 2);
  check(ok?.status === "aprobado", `intento 2 aprobado (es ${ok?.status ?? "—"})`, 4);
  check(inv.status === "pagada" && cents(inv.balance) === 0, `factura pagada, saldo ${inv.balance}`, 4);
  const fee = roundDiv(cents(inv.total) * pctBp(CARD_FEE_PERCENT) + cents(CARD_FEE_FIXED) * 10000, 10000);
  check(cents(ok?.feeEstimated) === fee, `comisión estimada ${fromCents(fee)} = ${CARD_FEE_PERCENT} % + ${CARD_FEE_FIXED} (es ${ok?.feeEstimated})`, 4);
  const paidEv = await waitFor(async () => (await factOutbox("factura.pagada", (p) => p.invoiceId === inv.id))[0]);
  check(paidEv, "facturacion.factura.pagada", 4);
  check(await waitMsgs(A.accountId, "pago_recibido", { invoiceId: inv.id }), "pago_recibido por WhatsApp y correo", 4);
  say(`${inv.number}: intento 2 aprobado el ${pa(next)} · comisión estimada $${ok?.feeEstimated} (no se cobra al cliente) · retención de ITBMS $${ok?.itbmsWithheld}`);
});

await runStep(5, `uso de ${P0}: 20 equipos, una visita extra aceptada y otra rechazada, un incumplimiento simulado y tres reales; segundo medio de pago`, async () => {
  need(A.accountId && A.siteId, "la cuenta A (paso 1)");
  // (a) Phase 8: Vijor NetOps' monthly usage (integraciones /dev/netops/usage) → clientes counts devicesCounted (the
  // signed contract bills devices, servers excluded) → clientes.usuarios.actualizados {netops_count} → facturacion usage
  const usage = await call("POST", `${INTEGRACIONES}/api/v1/dev/netops/usage`, { accountId: A.accountId, period: P0, devicesCounted: 20, usersCounted: 22, servers: 1 });
  check(usage.status === 200 && usage.body?.status === "procesado", `uso mensual de NetOps: 20 equipos (${usage.body?.status ?? detail(usage.body)})`, 5);
  const ev = await waitFor(async () =>
    listOf(await outbox(CLIENTES, "clientes.usuarios.actualizados.v1")).find((r) => r.payload?.accountId === A.accountId && r.payload?.period === P0),
  );
  check(
    ev?.payload?.billedUsers === 20 && ev?.payload?.contractedUsers === A.users && ev?.payload?.source === "netops_count",
    `clientes.usuarios.actualizados {facturados 20, contratados ${A.users}, netops_count} (es ${ev?.payload?.billedUsers}/${ev?.payload?.contractedUsers}/${ev?.payload?.source})`,
    5,
  );
  // (b) extra visits: one accepted and checked out, one rejected
  const t = await post(`${MESA}/api/v1/tickets`, { accountId: A.accountId, siteId: A.siteId, subject: "TEST DEMO4 visitas", description: "Visitas en sitio de la demo de la Fase 4" });
  S.tickets.push(t.id);
  const first = await post(`${MESA}/api/v1/tickets/${t.id}/visits`, { siteId: A.siteId });
  S.visits.push(first.visit.id);
  check(first.billableExtra === false, "visita 1 incluida en el plan", 5);
  const extra = async (label) => {
    const r = await post(`${MESA}/api/v1/tickets/${t.id}/visits`, { siteId: A.siteId });
    S.visits.push(r.visit.id);
    check(r.billableExtra === true, `${label}: visita extra`, 5);
    const q = need(await waitFor(async () => listOf(await get(`${VENTAS}/api/v1/quotes?kind=visita_extra&visitId=${r.visit.id}`))[0], 45), `la cotización de la ${label}`);
    await waitFor(async () => ((await get(`${MESA}/api/v1/visits/${r.visit.id}`)).extraQuote?.status === "enviada" ? true : undefined));
    return { visit: r.visit, quote: q };
  };
  const answer = (q, accion) => call("POST", `${WEB}/api/cotizaciones/${q.id}?token=${q.token}&accion=${accion}`, { consent: true, turnstileToken: "demo" });
  const v2 = await extra("visita 2");
  const acc = await answer(v2.quote, "aceptar_visita");
  check(acc.status === 200 && acc.body?.status === "aceptada", `visita 2 aceptada (HTTP ${acc.status} ${detail(acc.body)})`, 5);
  await waitFor(async () => ((await get(`${MESA}/api/v1/visits/${v2.visit.id}`)).extraQuote?.status === "aceptada" ? true : undefined));
  const now = new Date().toISOString();
  await post(`${MESA}/api/v1/visits/${v2.visit.id}/checkin`, { clientEventId: randomUUID(), at: now, sentAt: now, geo: { lat: 8.9824, lng: -79.5199, accuracyM: 12 } });
  const outAt = new Date().toISOString();
  const out = await post(`${MESA}/api/v1/visits/${v2.visit.id}/checkout`, { clientEventId: randomUUID(), at: outAt, sentAt: outAt, summary: "Demo Fase 4: revisión en sitio terminada." });
  check(out.status === "hecha", `visita 2 hecha (es ${out.status})`, 5);
  const q2 = await get(`${VENTAS}/api/v1/quotes/${v2.quote.id}`);
  A.extraVisit = { visitId: v2.visit.id, price: q2.priceTerms?.extraVisitPrice };
  check(A.extraVisit.price, `precio aceptado de la visita extra en su cotización (${A.extraVisit.price})`, 5);
  const v3 = await extra("visita 3");
  const rej = await call("POST", `${WEB}/api/cotizaciones/${v3.quote.id}?token=${v3.quote.token}&accion=rechazar_visita`, { turnstileToken: "demo" });
  check(rej.status === 200 && rej.body?.status === "rechazada", `visita 3 rechazada (HTTP ${rej.status})`, 5);
  const voided = await waitFor(async () => listOf(await outbox(MESA, "mesa.visita_extra.anulada.v1")).find((x) => x.payload?.visitId === v3.visit.id));
  check(voided, "mesa.visita_extra.anulada de la visita 3", 5);
  A.voidedVisitId = v3.visit.id;
  await call("POST", `${MESA}/api/v1/tickets/${t.id}/resolve`, { resolutionCode: "no_procede", note: "Demo Fase 4: visitas verificadas" });
  // (c) a simulated breach (mesa's dev clock) is never credited
  const st = await post(`${MESA}/api/v1/tickets`, { accountId: A.accountId, siteId: A.siteId, subject: "TEST DEMO4 reloj simulado", description: "Incumplimiento simulado de la demo" });
  S.tickets.push(st.id);
  const sd = await get(`${MESA}/api/v1/tickets/${st.id}`);
  await post(`${MESA}/api/v1/dev/tickets/${st.id}/sla/evaluate`, { at: iso(ms(need(sd.sla?.responseDueAt, "el vencimiento de respuesta del ticket")) + MIN) });
  const simEv = await waitFor(async () => listOf(await outbox(MESA, "mesa.sla.incumplido.v1")).find((x) => x.payload?.ticketId === st.id));
  check(simEv?.payload?.simulated === true, "mesa publicó un incumplimiento simulated: true", 5);
  await call("POST", `${MESA}/api/v1/tickets/${st.id}/resolve`, { resolutionCode: "no_procede", note: "Demo Fase 4" });
  // (d) three real (non-simulated) breaches through the dev entry of facturacion
  A.breaches = [];
  const breachedAt = new Date().toISOString();
  for (let i = 1; i <= 3; i++) {
    const p = {
      ticketId: randomUUID(),
      number: `TK-${P0.slice(0, 4)}-D4${stamp.slice(-3)}${i}`,
      accountId: A.accountId,
      contractId: A.supportContractId,
      company: A.company,
      kind: "respuesta",
      dueAt: iso(ms(breachedAt) - H),
      breachedAt,
      period: P0,
      channel: "whatsapp",
      ticketKind: "incidente",
      priority: "media",
      subject: `TEST DEMO4 incumplimiento ${i}`,
      simulated: false,
    };
    await post(`${FACT}/api/v1/dev/sla-breaches`, p);
    A.breaches.push(p);
  }
  await sleep(3000);
  const ledger = listOf(await get(`${FACT}/api/v1/sla-breaches?accountId=${A.accountId}`));
  const real = ledger.filter((b) => A.breaches.some((x) => x.number === b.number));
  check(real.length === 3 && real.every((b) => !b.ignoredReason), `3 incumplimientos en el registro de facturación, ninguno ignorado (hay ${real.length})`, 5);
  check(!ledger.some((b) => b.number === sd.number), `el incumplimiento simulado de ${sd.number} no se guardó`, 5);
  // a second method "aprobar" becomes the default
  const { method } = await registerMethod(A, "aprobar", 5);
  check(method.isDefault, "el segundo medio queda predeterminado", 5);
  say(`20 equipos → clientes factura 20 usuarios · visita 2 aceptada y hecha ($${A.extraVisit.price} + ITBMS), visita 3 rechazada y anulada`);
  say(`incumplimiento simulado ${sd.number}: no se guarda · 3 incumplimientos reales (${A.breaches.map((b) => b.number).join(", ")}) · medio nuevo: ${method.label}`);
});

await runStep(6, `factura de ${P1}: mensualidad congelada + usuarios contados + visita extra + créditos SLA, cobrada al instante`, async () => {
  need(A.inv0 && A.breaches?.length === 3, "los pasos 3 a 5");
  await bill(A.accountId, M1);
  const inv1 = (await invoicesOf(A.accountId)).find((i) => i.period === P1 && i.kind === "mensual");
  const inv = await invoice(need(inv1?.id, `la factura mensual de ${P1}`));
  A.inv1 = inv;
  const t = A.priceTerms;
  const rec = [...linesOf(inv, "plan", P1), ...linesOf(inv, "usuarios_contratados", P1), ...linesOf(inv, "conecta", P1), ...linesOf(inv, "combo", P1).filter((l) => !String(l.ref).startsWith("combo_conteo:"))];
  const recC = sumC(rec);
  const s = cents(t.supportPlan.price) + Math.max(0, A.users - t.supportPlan.maxUsers) * cents(t.extraUserPrice);
  const monthlyRecurring = s + comboC(s, t.comboPercent) + A.sites.length * cents(t.internetPlan.pricePerSite);
  check(recC === monthlyRecurring, `líneas recurrentes ${fromCents(recC)} = mensualidad sin ITBMS ${fromCents(monthlyRecurring)} (foto)`, 6);
  check(recC + itbmsC(recC, inv.itbmsRate) === cents(A.monthlyTotal), `con ITBMS ${fromCents(recC + itbmsC(recC, inv.itbmsRate))} = mensualidad firmada ${A.monthlyTotal}`, 6);
  for (const l of linesOf(inv, "plan", P1)) check(cents(l.unitPrice) === cents(t.supportPlan.price), `precio del plan ${l.unitPrice} = foto ${t.supportPlan.price} (precio congelado)`, 6);
  const served0 = servedDays(P0, A.startAt, null);
  const conteo = linesOf(inv, "usuarios_conteo");
  const conteoC = prorateC(3 * cents(t.extraUserPrice), served0, daysInPeriod(P0));
  if (factStatus.countedUsersBilling) {
    check(conteo.length === 1 && cents(conteo[0].amount) === conteoC && conteo[0].period === P0, `usuarios contados de ${P0}: 3 × ${t.extraUserPrice} × ${served0}/${daysInPeriod(P0)} = ${fromCents(conteoC)} (es ${conteo[0]?.amount})`, 6);
    const cc = (inv.lines ?? []).filter((l) => String(l.ref).startsWith("combo_conteo:"));
    check(cc.length === 1 && cents(cc[0].amount) === comboC(conteoC, t.comboPercent), `combo sobre los usuarios contados ${fromCents(comboC(conteoC, t.comboPercent))} (es ${cc[0]?.amount})`, 6);
  } else check(conteo.length === 0, "sin usuarios contados (BILLING_COUNTED_USERS=false)", 6);
  const visits = linesOf(inv, "visita_extra");
  check(visits.length === 1 && visits[0].ref === `visita:${A.extraVisit.visitId}`, `una visita extra, la aceptada (hay ${visits.length}; nunca la anulada)`, 6);
  check(visits[0] && cents(visits[0].amount) === cents(A.extraVisit.price), `visita extra al precio aceptado ${A.extraVisit.price} (es ${visits[0]?.amount})`, 6);
  const credits = linesOf(inv, "credito_sla");
  const creditC = -roundDiv(supportBasisC(A, true) * pctBp(t.slaCreditPercent), 10000);
  check(credits.length === 3 && credits.every((l) => cents(l.amount) === creditC), `3 créditos SLA de ${fromCents(creditC)} (${t.slaCreditPercent} % de ${fromCents(supportBasisC(A, true))}; hay ${credits.length})`, 6);
  const tot = totalsOf(inv.lines, inv.itbmsRate);
  check(sameTotals(inv, tot), `factura completa en centavos: ${fmtTotals(tot)}`, 6);
  check(inv.status === "pagada", `cobrada al instante con el medio "aprobar" (estado ${inv.status})`, 6);
  const reg = await waitFor(async () => (await factOutbox("pago.registrado", (p) => p.invoiceId === inv.id))[0]);
  check(reg?.payload?.partial === false, "facturacion.pago.registrado {partial: false}", 6);
  say(`${inv.number}: ${(inv.lines ?? []).map((l) => `${l.source} ${l.amount}`).join(" · ")}`);
  say(`total $${inv.total} · pagada · los precios unitarios son los de la foto del ${pa(t.pricedAt)}`);
});

await runStep(7, `cobranza de ${P2}: 4 rechazos, avisos 3/7/15, suspensión el día 18; mesa, integraciones y notificaciones la respetan`, async () => {
  need(A.inv1, "la factura del paso 6");
  const { method } = await registerMethod(A, "rechazar", 7);
  check(method.isDefault, "medio que siempre rechaza, predeterminado", 7);
  await bill(A.accountId, M2);
  const inv2 = (await invoicesOf(A.accountId)).find((i) => i.period === P2 && i.kind === "mensual");
  let inv = await invoice(need(inv2?.id, `la factura de ${P2}`));
  A.inv2 = inv;
  for (let k = 2; k <= 4; k++) {
    const next = need(inv.charge?.nextChargeAt, `el instante del intento ${k}`);
    await bill(A.accountId, next);
    inv = await invoice(inv.id);
  }
  const rejected = (inv.payments ?? []).filter((p) => p.status === "rechazado");
  check(rejected.length === 4, `4 intentos rechazados (hay ${rejected.length})`, 7);
  const final = await waitFor(async () => (await factOutbox("cobro.fallido", (p) => p.invoiceId === inv.id && p.final === true))[0]);
  check(final?.payload?.attempt === 4, "el intento 4 es el final", 7);
  const finalMsg = await waitFor(async () => (await accountMsgs(A.accountId, "cobro_fallido", { invoiceId: inv.id })).find((m) => String(m.body).includes("Ya no haremos más intentos")));
  check(finalMsg, 'cobro_fallido final: "Ya no haremos más intentos…"', 7);
  const due = inv.dueAt;
  const dueLabel = dateLabel(dueDateOf(due));
  for (const k of [3, 7]) await bill(A.accountId, dunAt(due, k));
  const venc = await waitFor(async () => {
    const rows = await factOutbox("factura.vencida", (p) => p.invoiceId === inv.id);
    return rows.length >= 2 ? rows : undefined;
  });
  check(venc && [3, 7].every((d) => venc.some((r) => r.payload.daysOverdue === d)), "facturacion.factura.vencida a los 3 y 7 días", 7);
  const remind = await waitFor(async () => {
    const rows = await accountMsgs(A.accountId, "factura_vencida", { invoiceId: inv.id });
    return rows.length >= 4 ? rows : undefined;
  });
  check(remind, "factura_vencida ×2 (WhatsApp y correo)", 7);
  check(remind?.every((m) => String(m.body).includes(dueLabel)), `el recordatorio dice "venció el ${dueLabel}"`, 7);
  await bill(A.accountId, dunAt(due, 15));
  check(await waitMsgs(A.accountId, "aviso_suspension", { invoiceId: inv.id }), "aviso_suspension por WhatsApp y correo", 7);
  const notice = await waitFor(async () => {
    const d = await invoice(inv.id);
    const s = (d.dunningSteps ?? []).find((x) => x.step === "aviso_15");
    return s?.noticeSentAt && s.noticeChannels?.whatsapp?.at && s.noticeChannels?.email?.at ? s : undefined;
  }, 45);
  // notice_channels = { whatsapp: { at, source: "enviado"|"constancia", note? }, email: {…} }; notice_sent_at = the later `at`
  const chans = notice ? [notice.noticeChannels.whatsapp, notice.noticeChannels.email] : [];
  check(
    notice && chans.every((c) => c.source === "enviado") && ms(notice.noticeSentAt) === Math.max(...chans.map((c) => ms(c.at))),
    "dunning_steps: aviso enviado por los dos canales (notice_sent_at = el último envío)",
    7,
  );
  await bill(A.accountId, dunAt(due, 18));
  const susp = await waitFor(async () => (await factOutbox("cuenta.suspendida", (p) => p.accountId === A.accountId))[0]);
  check(susp, "facturacion.cuenta.suspendida", 7);
  const st = await waitFor(async () => ((await get(`${CLIENTES}/api/v1/accounts/${A.accountId}`)).status === "suspendido" ? true : undefined), 30);
  check(st, "clientes: cuenta suspendido", 7);
  check(await waitMsgs(A.accountId, "cuenta_suspendida"), "cuenta_suspendida al cliente (WhatsApp y correo)", 7);
  if (notifStatus.internalWhatsapp) check(await waitFor(async () => ((await internalMsgs("cuenta_suspendida_interna", A.company)).length > 0 ? true : undefined)), "alerta interna cuenta_suspendida_interna", 7);
  await sleep(4000); // clientes.cuenta.actualizada reaches mesa and integraciones
  const text = "Hola, no tenemos internet en la oficina";
  await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { from: `507${A.phone}`, text, name: "Ana Pérez" });
  const tk = need(await waitFor(async () => listOf(await get(`${MESA}/api/v1/tickets?accountId=${A.accountId}&channel=whatsapp`)).find((x) => !["resuelto", "cerrado"].includes(x.status))), "el ticket de WhatsApp");
  S.tickets.push(tk.id);
  A.suspendedTicket = tk.id;
  const td = await get(`${MESA}/api/v1/tickets/${tk.id}`);
  check(td.sla?.state === "exento" && td.sla?.exempt === true, `ticket ${td.number} con SLA exento (es ${td.sla?.state})`, 7);
  check(td.accountStatus === "suspendido", `accountStatus suspendido (es ${td.accountStatus})`, 7);
  check(await waitFor(async () => (listOf(await msgs(`ticketId=${tk.id}&templateCode=ticket_abierto_suspendida`)).length > 0 ? true : undefined)), "respuesta ticket_abierto_suspendida", 7);
  const v = await call("POST", `${MESA}/api/v1/tickets/${tk.id}/visits`, { siteId: A.siteId });
  check(v.status === 409 && errCode(v.body) === "cuenta_suspendida", `agendar visita → 409 cuenta_suspendida (HTTP ${v.status} ${detail(v.body)})`, 7);
  // Phase 8: a Vijor NetOps notice for the suspended account is discarded by integraciones (cuenta_no_activa)
  const req = await call("POST", `${INTEGRACIONES}/api/v1/dev/netops/tickets`, { accountId: A.accountId, kind: "device_alert", severity: "critical", title: "SRV-ARCHIVOS dejó de reportar (demo Fase 4)" });
  check(
    req.status === 200 && req.body?.status === "descartado" && req.body?.reason === "cuenta_no_activa" && !req.body?.ticketId,
    `integraciones: el aviso de NetOps no abre ticket (${req.body?.status ?? req.status} ${req.body?.reason ?? ""})`,
    7,
  );
  if (req.body?.externalId) {
    await sleep(2000);
    const none = listOf(await get(`${MESA}/api/v1/tickets?accountId=${A.accountId}&externalRef=${encodeURIComponent(`netops:${req.body.externalId}`)}`));
    check(none.length === 0, `mesa sin ticket para el aviso de NetOps (hay ${none.length})`, 7);
  }
  say(`${inv.number} $${inv.total}: 4 rechazos · venció el ${dueLabel} · avisos ${pa(dunAt(due, 3))}, ${pa(dunAt(due, 7))}, aviso de suspensión ${pa(dunAt(due, 15))}`);
  say(`suspendida el ${pa(dunAt(due, 18))} · ticket ${td.number} exento · visita rechazada · aviso de Vijor NetOps descartado (cuenta no activa)`);
});

await runStep(8, "pago con Yappy y reactivación — /public/invoices/:id/pay {gateway yappy} · /dev/pagos/sessions/:id/complete {at}", async () => {
  const inv2 = need(A.inv2, "la factura vencida (paso 7)");
  const d0 = await invoice(inv2.id);
  const token = tokenOf(d0.publicUrl);
  const paidAt = dunAt(d0.dueAt, 19);
  const pay = await post(`${FACT}/api/v1/public/invoices/${inv2.id}/pay?token=${token}`, { gateway: "yappy" });
  check(pay.mode === "simulated" && pay.sessionId, `sesión de prueba de Yappy (${pay.mode})`, 8);
  const wall = Date.now();
  await post(`${FACT}/api/v1/dev/pagos/sessions/${pay.sessionId}/complete`, { outcome: "aprobado", at: iso(paidAt) });
  const inv = await invoice(inv2.id);
  const p = (inv.payments ?? []).find((x) => x.channel === "yappy" && x.status === "aprobado");
  check(inv.status === "pagada", `factura pagada (es ${inv.status})`, 8);
  check(p && ms(p.settledAt) === paidAt && ms(p.settledAt) >= ms(inv.issuedAt), `pagada el ${pa(paidAt)} (≥ emisión)`, 8);
  const re = await waitFor(async () => (await factOutbox("cuenta.reactivada", (x) => x.accountId === A.accountId))[0]);
  check(re && ms(re.payload.reactivatedAt) === paidAt, `facturacion.cuenta.reactivada {reactivatedAt ${pa(re?.payload?.reactivatedAt)}}`, 8);
  const acct = await waitFor(async () => {
    const a = await get(`${CLIENTES}/api/v1/accounts/${A.accountId}`);
    return a.status === "activo" ? a : undefined;
  });
  check(acct, "clientes: cuenta activo", 8);
  check(await waitFor(async () => ((await accountMsgs(A.accountId, "cuenta_reactivada")).length > 0 ? true : undefined)), "mensaje cuenta_reactivada", 8);
  const t = need(A.suspendedTicket, "el ticket del paso 7");
  const back = await waitFor(async () => {
    const x = await get(`${MESA}/api/v1/tickets/${t}`);
    return x.sla?.exempt === false ? x : undefined;
  });
  check(back, "el ticket del paso 7 ya no está exento", 8);
  // §17 M4: mesa starts the clock at meta.occurredAt of the clientes.cuenta.actualizada {status activo} it consumed
  // (not facturacion's reactivatedAt, which is the simulated due + 19). clientes' GET /dev/outbox lists that subject
  // when it allows it; otherwise the event's instant is bounded by the account row written in the same transaction.
  const clock = ms(back?.sla?.clockStartsAt);
  const evs = await call("GET", `${CLIENTES}/api/v1/dev/outbox?subject=${encodeURIComponent("clientes.cuenta.actualizada.v1")}&limit=100`);
  const evRow = evs.ok ? listOf(evs.body).find((r) => r.payload?.accountId === A.accountId && r.payload?.status === "activo" && ms(r.occurredAt) >= wall - 5000) : undefined;
  if (evRow) {
    check(clock === ms(evRow.occurredAt), `su reloj corre desde clientes.cuenta.actualizada {activo} (${pa(back?.sla?.clockStartsAt)} = ${pa(evRow.occurredAt)})`, 8);
  } else {
    const upd = ms(acct?.updatedAt);
    const reAt = ms(re?.occurredAt);
    check(
      back && acct && clock >= upd && clock <= upd + 2000 && (!reAt || clock >= reAt) && clock <= Date.now(),
      `su reloj corre desde la reactivación en clientes (${pa(back?.sla?.clockStartsAt)}; cuenta actualizada ${pa(acct?.updatedAt)})`,
      8,
    );
  }
  await call("POST", `${MESA}/api/v1/tickets/${t}/resolve`, { resolutionCode: "no_procede", note: "Demo Fase 4" });
  await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { from: `507${A.phone}`, text: "Ya pagamos, ¿pueden revisar la impresora?", name: "Ana Pérez" });
  const fresh = await waitFor(async () => listOf(await get(`${MESA}/api/v1/tickets?accountId=${A.accountId}&channel=whatsapp`)).find((x) => x.id !== t && !["resuelto", "cerrado"].includes(x.status)));
  if (fresh) S.tickets.push(fresh.id);
  // right after the restart the state is en_curso or en_riesgo, depending on the business hours (mesa §17 M4)
  check(fresh && fresh.sla?.exempt === false && ["en_curso", "en_riesgo"].includes(fresh.sla?.state), `ticket nuevo con SLA corriendo (es ${fresh?.sla?.state ?? "—"})`, 8);
  say(`Yappy de prueba $${p?.amount ?? "—"} el ${pa(paidAt)} · cuenta activa otra vez · ${fresh?.number ?? "TK-?"} con SLA ${fresh?.sla?.state ?? "—"}`);
});

await runStep(9, "fin de Conecta: sin cargo, nota de crédito por los días no prestados, y el combo desaparece del mes siguiente", async () => {
  const inv2 = need(A.inv2, "la factura de cobranza (paso 7)");
  const due = (await invoice(inv2.id)).dueAt;
  const cancelInstant = dunAt(due, 20);
  const effectiveDate = isoDatePa(dunAt(due, 21));
  const effectiveAt = dayStartPa(dunAt(due, 21)) + DAY;
  const { r, comp } = await cancelAt(A, need(A.internetContractId, "el contrato de internet de A"), cancelInstant, { exit: "anticipada", effectiveDate });
  check(r.exit === "anticipada", `clientes registró la salida anticipada (es ${r.exit})`, 9);
  check(comp && ms(comp.effectiveEndAt) === effectiveAt, `fin efectivo ${pa(comp?.effectiveEndAt)}`, 9);
  await bill(A.accountId, cancelInstant + H);
  const notes = await waitFor(async () => {
    const rows = (await creditNotesOf(A.accountId)).filter((n) => n.invoiceId === inv2.id && n.reason === "ajuste" && n.status === "emitida");
    return rows.length > 0 ? rows : undefined;
  });
  const cn = notes?.[0];
  const conecta = linesOf(await invoice(inv2.id), "conecta", P2);
  const servedC = servedDays(P2, periodStart(P2), effectiveAt);
  const netC = conecta.reduce((a, l) => a + cents(l.amount) - prorateC(cents(A.priceTerms.internetPlan.pricePerSite), servedC, daysInPeriod(P2)), 0);
  check(cn && cents(cn.taxable ?? cn.subtotal) === netC, `nota de crédito ajuste por ${daysInPeriod(P2) - servedC} días de Conecta: neto ${fromCents(netC)} (es ${cn?.taxable ?? cn?.subtotal ?? "—"})`, 9);
  check(cn && cents(cn.total) === netC + itbmsC(netC, A.inv2.itbmsRate), `total ${fromCents(netC + itbmsC(netC, A.inv2.itbmsRate))} (es ${cn?.total})`, 9);
  const refund = await waitFor(async () => (await factOutbox("reembolso.procesado", (p) => p.creditNoteId === cn?.id))[0]);
  check(refund?.payload?.status === "aprobado", `reembolso aprobado (es ${refund?.payload?.status ?? "—"})`, 9);
  const v = await billing(A.accountId);
  const sub = v.subscriptions?.find((s) => s.id === A.subscriptionId);
  check(sub?.status === "activa" && !(await invoicesOf(A.accountId)).some((i) => i.kind === "cierre"), "sin cargo por terminación: la suscripción sigue activa y no hay factura de cierre", 9);
  await registerMethod(A, "aprobar", 9);
  await bill(A.accountId, M3);
  const i3 = (await invoicesOf(A.accountId)).find((i) => i.period === P3 && i.kind === "mensual");
  const inv3 = await invoice(need(i3?.id, `la factura de ${P3}`));
  A.inv3 = inv3;
  check(linesOf(inv3, "conecta", P3).length === 0 && linesOf(inv3, "combo", P3).length === 0, `${P3}: sin Conecta ni combo`, 9);
  const plan = linesOf(inv3, "plan", P3);
  const users = linesOf(inv3, "usuarios_contratados", P3);
  const usersFull = Math.max(0, A.users - A.priceTerms.supportPlan.maxUsers) * cents(A.priceTerms.extraUserPrice);
  check(cents(plan[0]?.amount) === cents(A.priceTerms.supportPlan.price) && cents(users[0]?.amount) === usersFull, `soporte completo: plan ${plan[0]?.amount}, usuarios ${users[0]?.amount}`, 9);
  check(inv3.status === "pagada", `${inv3.number} cobrada (estado ${inv3.status})`, 9);
  say(`Conecta termina el ${pa(effectiveAt)} · ${cn?.number ?? "NC-?"} $${cn?.total ?? "—"} (ajuste) con reembolso ${refund?.payload?.status ?? "—"} · ${inv3.number}: ${(inv3.lines ?? []).map((l) => `${l.source} ${l.amount}`).join(" · ")}`);
});

await runStep(10, "garantía del primer mes (cuenta C): cancelación a los pocos días → nota de crédito neta y reembolso", async () => {
  await signUp(C, 10);
  const sub = need(await waitFor(async () => (await billing(C.accountId)).subscriptions?.[0], 60), "la suscripción de C");
  C.startAt = sub.startAt;
  const rows = need(await waitMsgs(C.accountId, "medio_pago_solicitud"), "medio_pago_solicitud de C");
  const link = rows.map((m) => SETUP_LINK.exec(m.body ?? "")).find(Boolean);
  C.setup = link ? { id: link[1], token: link[2] } : undefined;
  C.firstBehaviour = "aprobar";
  await registerMethod(C, "first", 10);
  await bill(C.accountId, Date.now() + MIN);
  const first = (await invoicesOf(C.accountId))[0];
  const inv = await invoice(need(first?.id, "la primera factura de C"));
  check(inv.status === "pagada" && inv.firstInvoice, `primera factura ${inv.number} pagada (estado ${inv.status})`, 10);
  const cancelInstant = Math.min(T0 + 10 * DAY, periodStart(P1) - 2 * H);
  if (cancelInstant !== T0 + 10 * DAY) say(`(la cancelación se registra el ${pa(cancelInstant)}, antes de fin de mes, para que no haya factura de ${P1})`);
  const { r } = await cancelAt(C, need(C.supportContractId, "el contrato de C"), cancelInstant, {});
  check(r.withinGuarantee === true && r.exit === "garantia", `dentro de la garantía (exit ${r.exit})`, 10);
  await bill(C.accountId, cancelInstant + H);
  const cn = (await waitFor(async () => {
    const xs = (await creditNotesOf(C.accountId)).filter((n) => n.reason === "garantia" && n.status === "emitida");
    return xs.length > 0 ? xs : undefined;
  }))?.[0];
  const rec = (inv.lines ?? []).filter((l) => ["plan", "usuarios_contratados", "usuarios_conteo", "conecta"].includes(l.source) || l.source === "combo");
  const netC = sumC(rec);
  const expect = netC + itbmsC(netC, inv.itbmsRate);
  check(cn && cents(cn.total) === expect, `nota de crédito garantía ${fromCents(expect)} = recurrente neto ${fromCents(netC)} + ITBMS (es ${cn?.total ?? "—"})`, 10);
  const inst = linesOf(inv, "instalacion");
  if (inst.length > 0) check(cents(cn?.total) < cents(inv.total), "la instalación cobrada no se acredita", 10);
  const refund = await waitFor(async () => (await factOutbox("reembolso.procesado", (p) => p.creditNoteId === cn?.id))[0]);
  check(refund?.payload?.status === "aprobado", `reembolso aprobado de lo pagado (es ${refund?.payload?.status ?? "—"})`, 10);
  const told = await waitFor(async () => (await accountMsgs(C.accountId, "nota_credito_emitida")).find((m) => String(m.body).includes("garantía del primer mes")));
  check(told, 'nota_credito_emitida "garantía del primer mes"', 10);
  const after = await invoice(inv.id);
  if (cents(after.balance) > 0) {
    await bill(C.accountId, dunAt(after.dueAt, 15));
    const v15 = await waitFor(async () => (await factOutbox("factura.vencida", (p) => p.invoiceId === inv.id && p.daysOverdue === 15))[0]);
    check(v15?.payload?.serviceInForce === false && !v15?.payload?.suspensionAt, "saldo sin servicio: factura.vencida {15, serviceInForce false}, sin fecha de suspensión", 10);
    check((await accountMsgs(C.accountId, "aviso_suspension")).length === 0, "nunca aviso_suspension", 10);
    if (notifStatus.internalWhatsapp) check(await waitFor(async () => ((await internalMsgs("cobro_sin_servicio", C.company)).length > 0 ? true : undefined)), "alerta interna cobro_sin_servicio", 10);
  } else say(`sin saldo después de la nota de crédito (instalación ${inst.length > 0 ? "pagada" : "no cobrada"}): no hay recordatorios que probar`);
  const before = (await invoicesOf(C.accountId)).length;
  await bill(C.accountId, M1);
  check((await invoicesOf(C.accountId)).length === before, `${P1}: ninguna factura nueva para C`, 10);
  say(`${C.company}: ${inv.number} $${inv.total} pagada → cancelada el ${pa(cancelInstant)} → ${cn?.number ?? "NC-?"} $${cn?.total ?? "—"} (garantía) y reembolso ${refund?.payload?.status ?? "—"}`);
});

await runStep(11, "terminación anticipada (A): vista previa del cargo, nota de crédito de días no prestados y factura de cierre", async () => {
  const inv3 = need(A.inv3, `la factura de ${P3} (paso 9)`);
  const effectiveDate = isoDatePa(M3 + 4 * DAY);
  const effectiveAt = dayStartPa(M3 + 4 * DAY) + DAY;
  // `at` = the simulated cancellation instant (dev|test only): the guarantee window is judged on the demo clock, not today
  const preview = await get(`${FACT}/api/v1/contracts/${A.supportContractId}/termination-preview?exit=anticipada&effectiveDate=${effectiveDate}&at=${encodeURIComponent(iso(M3 + DAY))}`);
  const v = await billing(A.accountId);
  const sub = v.subscriptions.find((s) => s.id === A.subscriptionId);
  const months = fullMonthsBetween(effectiveAt, sub.initialEndAt);
  const waived = sub.installationWaived === true && cents(sub.installationValue ?? "0") > 0;
  const chargeC = waived ? roundDiv(cents(sub.installationValue) * months, sub.termMonths) : 0;
  check(cents(amountOf(preview.charge)) === chargeC, `cargo ${fromCents(chargeC)} = ${waived ? `instalación ${sub.installationValue} × ${months} ÷ ${sub.termMonths}` : "0.00 (instalacion_cobrada)"} (vista previa ${amountOf(preview.charge)}, ${preview.reason})`, 11);
  if (waived) check(preview.monthsLeft === months && preview.reason === "cobrado", `meses restantes ${months} (vista previa ${preview.monthsLeft})`, 11);
  else check(preview.reason === "instalacion_cobrada", `motivo instalacion_cobrada (es ${preview.reason})`, 11);
  const { r } = await cancelAt(A, A.supportContractId, M3 + DAY, { exit: "anticipada", effectiveDate });
  check(r.exit === "anticipada", "clientes registró la terminación anticipada", 11);
  await bill(A.accountId, effectiveAt + H);
  const cn = (await waitFor(async () => {
    const xs = (await creditNotesOf(A.accountId)).filter((n) => n.invoiceId === inv3.id && n.reason === "terminacion" && n.status === "emitida");
    return xs.length > 0 ? xs : undefined;
  }))?.[0];
  const served = servedDays(P3, periodStart(P3), effectiveAt);
  const support = [...linesOf(inv3, "plan", P3), ...linesOf(inv3, "usuarios_contratados", P3)];
  const netC = support.reduce((a, l) => a + cents(l.amount) - prorateC(cents(l.amount), served, daysInPeriod(P3)), 0);
  check(cn && cents(cn.total) === netC + itbmsC(netC, inv3.itbmsRate), `nota de crédito terminación ${fromCents(netC + itbmsC(netC, inv3.itbmsRate))} por ${daysInPeriod(P3) - served} días no prestados (es ${cn?.total ?? "—"})`, 11);
  const cierre = (await invoicesOf(A.accountId)).find((i) => i.kind === "cierre");
  if (chargeC > 0) {
    const ci = await invoice(need(cierre?.id, "la factura de cierre"));
    const line = linesOf(ci, "terminacion");
    check(line.length === 1 && cents(line[0].amount) === chargeC, `factura de cierre con el cargo ${fromCents(chargeC)} (es ${line[0]?.amount})`, 11);
    check(ci.status === "pagada", `factura de cierre cobrada (estado ${ci.status})`, 11);
  } else check(!cierre, "sin cargo: no hay factura de cierre", 11);
  const end = await waitFor(async () => ((await billing(A.accountId)).subscriptions.find((s) => s.id === A.subscriptionId)?.status === "terminada" ? true : undefined), 15);
  check(end, "suscripción terminada", 11);
  say(`termina el ${pa(effectiveAt)} · vista previa $${amountOf(preview.charge)} (${preview.reason}) · ${cn?.number ?? "NC-?"} $${cn?.total ?? "—"} · cierre ${cierre?.number ?? "—"}`);
});

await runStep(12, "revisión fiscal y de seguridad: todo es de prueba y nada queda pendiente", async () => {
  for (const X of [A, C]) {
    need(X.accountId, `la cuenta ${X.tag}`);
    const invs = await invoicesOf(X.accountId);
    const notes = await creditNotesOf(X.accountId);
    check(invs.length > 0, `${X.tag}: tiene facturas`, 12);
    for (const d of [...invs, ...notes]) {
      check(d.pacSimulated === true && /^FE-SIM-/.test(d.cufe ?? ""), `${d.number}: documento de prueba con CUFE FE-SIM-`, 12);
      check(!["borrador", "rechazada"].includes(d.status), `${d.number}: no queda en ${d.status}`, 12);
    }
    const b = await billing(X.accountId);
    check(b.suspension === null && cents(b.balance) === 0, `${X.tag}: sin suspensión abierta y saldo ${b.balance}`, 12);
    say(`${X.tag}: ${invs.length} facturas y ${notes.length} notas de crédito, todas FE-SIM- · saldo $${b.balance}`);
  }
  const st = await get(`${FACT}/api/v1/status`);
  check(st.envName === "dev" && st.paymentsMode === "simulated" && st.pacMode === "simulated", "los /dev/* existen solo porque ENV_NAME=dev y los modos son simulados", 12);
});

await runStep(13, "promesas de facturación: solo se encienden las que esta corrida probó — PUT /flags/:key (catalogo) · sitio", async () => {
  const before = S.flagsBefore ?? new Map();
  for (const [key, proofs] of PROVEN_FLAGS) {
    const ok = proofs.every(passed);
    if (ok) {
      await put(`${CATALOGO}/api/v1/flags/${key}`, { implemented: true });
      say(`${key}: ON (pasos ${proofs.join(", ")} pasaron)`);
    } else say(`${key}: ${before.get(key) ? "sigue ON (estaba ON antes; la demo nunca apaga un flag)" : "sigue OFF"} — fallaron ${proofs.filter((p) => !passed(p)).join(", ")}`);
  }
  const state = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
  check(state.get("usuario_adicional_automatico") !== true, "usuario_adicional_automatico sigue OFF (necesita Vijor NetOps real)", 13);
  for (const k of ["monitoreo_antivirus", "respaldo_nube", "respaldo_probado_mensual", "internet_lo_resolvemos", "confidencialidad_bitacora"])
    check(state.get(k) !== true, `${k} sigue OFF (depende de Vijor NetOps)`, 13);
  for (const k of OWNER_FLAGS) {
    check(state.get(k) === before.get(k), `${k} sin cambios (${state.get(k)})`, 13);
    say(`${k}: control disponible; los publica el dueño`);
  }
  const live = await get(`${FACT}/api/v1/status`);
  const staging = { ...live, envName: "staging" };
  const locks = BILLING_LOCKED.map((k) => [k, billingLock(k, staging)]);
  check(locks.every(([, l]) => l), `como en staging, el ERP bloquea los 5 flags de facturación (${locks.filter(([, l]) => !l).map(([k]) => k).join(", ") || "todos bloqueados"})`, 13);
  say(`bloqueo del ERP en staging: ${locks.map(([k, l]) => `${k} → "${l}"`).join(" · ")}`);
  check(BILLING_LOCKED.every((k) => billingLock(k, live) === null), `en ${live.envName} el ERP levanta el bloqueo (ambiente de desarrollo)`, 13);
  check(billingLock("cobro_automatico", null) === BILLING_UNAVAILABLE, `sin /status de facturacion el ERP bloquea: "${BILLING_UNAVAILABLE}"`, 13);
  const wanted = "Cobro automático por tarjeta o ACH. También puedes pagar con Yappy.";
  const wrong = "Cobro automático por tarjeta, ACH o Yappy";
  if (state.get("cobro_automatico")) {
    const deadline = Date.now() + (2 * REVALIDATE_SECONDS + 30) * 1000;
    let page = pageText(await fetchHtml("/soporte-ti"));
    while (!page.includes(wanted) && Date.now() + 10_000 < deadline) {
      await sleep(10_000);
      page = pageText(await fetchHtml("/soporte-ti"));
    }
    check(page.includes(wanted), `/soporte-ti dice "${wanted}"`, 13);
  } else say("cobro_automatico OFF: /soporte-ti no muestra la condición de cobro");
  for (const p of ["/", "/soporte-ti"]) check(!pageText(await fetchHtml(p)).includes(wrong), `${p} nunca dice "${wrong}"`, 13);
  say(`flags: ${[...PROVEN_FLAGS.map(([k]) => k), "usuario_adicional_automatico", ...OWNER_FLAGS].map((k) => `${k}=${state.get(k)}`).join(" ")}`);
});

await runStep(14, "limpieza de la demo y dead letters — contratos, tickets, retención · VIJOR_DLQ", async () => {
  for (const v of S.visits) {
    await attempt(14, `cancelar la visita ${v}`, async () => {
      const r = await call("POST", `${MESA}/api/v1/visits/${v}/cancel`, { reason: "fin de la demo" });
      check(r.ok || r.status === 409, `cancelar la visita ${v}: HTTP ${r.status} ${detail(r.body)}`, 14);
    });
  }
  for (const X of [A, C].filter((x) => x.accountId)) {
    const open = (await attempt(14, `tickets abiertos de ${X.tag}`, () => get(`${MESA}/api/v1/tickets?accountId=${X.accountId}&open=true&limit=50`))) ?? [];
    for (const t of listOf(open)) {
      await attempt(14, `resolver ${t.number}`, async () => {
        const r = await call("POST", `${MESA}/api/v1/tickets/${t.id}/resolve`, { resolutionCode: "no_procede", note: "fin de la demo" });
        check(r.ok || r.status === 409, `resolver ${t.number}: HTTP ${r.status} ${detail(r.body)}`, 14);
      });
    }
    const contracts = (await attempt(14, `contratos de ${X.tag}`, async () => (await get(`${CLIENTES}/api/v1/accounts/${X.accountId}`)).contracts)) ?? [];
    for (const c of contracts.filter((x) => x.status !== "cancelado")) {
      await attempt(14, `cancelar ${c.number ?? c.id}`, async () => {
        const r = await call("POST", `${CLIENTES}/api/v1/contracts/${c.id}/cancel`, { reason: "fin de la demo" });
        check(r.ok || r.status === 409, `cancelar ${c.number ?? c.id}: HTTP ${r.status} ${detail(r.body)}`, 14);
      });
    }
    const after = (await attempt(14, `contratos de ${X.tag}`, async () => (await get(`${CLIENTES}/api/v1/accounts/${X.accountId}`)).contracts)) ?? [];
    check(after.every((c) => c.status === "cancelado"), `${X.tag}: todos los contratos cancelados`, 14);
    const invs = (await attempt(14, `facturas de ${X.tag}`, () => invoicesOf(X.accountId))) ?? [];
    check(invs.every((i) => i.status !== "emitida" || cents(i.balance) === 0), `${X.tag}: ningún cobro ni cobranza pendiente`, 14);
  }
  const released = await attempt(14, "liberar la retención", () => post(`${FACT}/api/v1/dev/billing/hold`, { on: false, companyPrefix: HOLD_PREFIX }));
  check(released && !(released.companyPrefixes ?? []).includes(HOLD_PREFIX), `retención "${HOLD_PREFIX}" liberada`, 14);
  await sleep(3000);
  const dlqAfter = await dlqCounts(jsm);
  S.grown = DLQ_SUBJECTS.filter((s) => dlqAfter[s] > dlqBefore[s]);
  for (const s of S.grown) check(false, `${s}: ${dlqBefore[s]} → ${dlqAfter[s]} mensajes (revisa /tmp/${s.slice(4)}.log)`, 14);
  if (S.grown.length === 0) say(`DLQ sin mensajes nuevos (${fmtCounts(dlqAfter)})`);
});

await nc.close().catch(() => undefined);
const verified = Array.from({ length: 15 }, (_, i) => i).filter(passed).length;
if (failures.size > 0) {
  console.log("\nPasos con fallas:");
  for (const [n, labels] of [...failures.entries()]) for (const label of labels) console.log(`   [${n}] ${label}`);
}
console.log(`\nFase 4: ${verified}/15 pasos verificados${(S.grown ?? []).length > 0 ? " · la DLQ creció" : ""}.\n`);
process.exit(verified === 15 && (S.grown ?? []).length === 0 ? 0 : 1);
