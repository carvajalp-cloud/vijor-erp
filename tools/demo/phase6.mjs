#!/usr/bin/env node
// Guided demo of Phase 6 — Contabilidad + Mercadeo (CONTRACT §16, ADR-0014). Four leads arrive with their origin
// (site forms with first/last touch, an inbound WhatsApp), the follow-up sequence writes to them inside the Panamá send
// window, BAJA by WhatsApp from a non-customer stops it, a promotional campaign reaches only who agreed (one channel per
// person), the e-mail opt-out link and the weekly cap work per person, lead A signs and pays (attributed to its
// campaign) and its BAJA as a customer still opens a ticket; contabilidad posts the invoice and the payment once
// (a NATS republish changes nothing), the current Panamá month C is closed, late documents and an unmapped concept go
// to C+1, a reversal corrects an entry and the accountant's CSV files are reproducible. No flag changes (§14).
// Every marketing run / schedule / preview uses windowAt() (the demo's copy of mercadeo's nextSendAt), so the demo
// passes at night, on weekends and on holidays. The whole run is wrapped in try … finally: sequences' `active`, role
// mappings and C (when this run closed it) are restored even when a step fails.
// Needs: stack up (core + auth + pdf); catalogo 3010, ventas 3011, clientes 3012, mesa 3013, integraciones 3014,
// notificaciones 3015, facturacion 3016, contabilidad 3017, mercadeo 3018, reportes 3019 with AUTH_DISABLED=true and
// ENV_NAME=dev, every mode simulated; web 3100 (/api/leads). apps/portal and apps/tecnico stay stopped (RAM).
// Exit code: 0 = 14/14 steps verified and no new dead letters; 1 = a check failed or VIJOR_DLQ grew; 2 = a
// precondition of step [0] failed (nothing was created).
import { createHash, randomUUID } from "node:crypto";

import { JSONCodec, connect } from "nats";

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
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
const AUTH = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};
const USER_AGENT = "VijorDemoP6/1.0 (pnpm demo:phase6)";
const HOLD_PREFIX = "TEST DEMO6 ";
const TOTAL_STEPS = 14;
const S1_CODE = "seguimiento_lead_nuevo";
const S2_CODE = "recordatorio_cotizacion";
const ACCOUNTANT = process.env.DEMO_ACCOUNTANT_EMAIL ?? "contador@vijor.test";

// ── helpers (copied from phase5.mjs): step, say, call, json, waitFor, check, runStep, attempt, msgs, outbox, DLQ ──
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const say = (msg) => console.log(`   ${msg}`);
const warn = (msg) => console.log(`   \x1b[33maviso: ${msg}\x1b[0m`);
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
      [b.errors?.[0]?.code ?? b.errors?.[0]?.path ?? b.code, b.errors?.[0]?.message ?? b.detail ?? b.message]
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
const listOf = (b) => (Array.isArray(b) ? b : (b?.items ?? b?.data ?? b?.rows ?? []));
const firstLine = (s) => {
  const line = String(s ?? "").split("\n")[0];
  return line.length > 130 ? `${line.slice(0, 130)}…` : line;
};

// ── Panamá time (UTC−5 all year, no DST; same rules as each service's src/domain/time.ts) ──────────────────────────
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

// ── windowAt(): the demo's copy of mercadeo's nextSendAt (src/domain/window.ts + holidays.ts, CONTRACT D21, B5) ────
// Window Panamá: Mon–Fri [08:00, 18:00), Sat [08:00, 12:00), never on Sunday nor on a national holiday. Keep the
// holiday list equal to services/mercadeo/src/domain/holidays.ts (itself a copy of mesa's holidays-pa.ts).
const PA_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-09", "2026-02-16", "2026-02-17", "2026-04-03", "2026-05-01", "2026-11-03", "2026-11-04",
  "2026-11-05", "2026-11-10", "2026-11-28", "2026-12-08", "2026-12-20", "2026-12-25",
  "2027-01-01", "2027-01-09", "2027-02-08", "2027-02-09", "2027-03-26", "2027-05-01", "2027-11-03", "2027-11-04",
  "2027-11-05", "2027-11-10", "2027-11-28", "2027-12-08", "2027-12-20", "2027-12-25",
]);
const paParts = (t) => {
  const d = new Date(ms(t) - PA);
  return { weekday: d.getUTCDay(), isoDate: d.toISOString().slice(0, 10), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
};
const closeMinute = (weekday, isoDate) => (weekday === 0 || PA_HOLIDAYS.has(isoDate) ? null : weekday === 6 ? 12 * 60 : 18 * 60);
const inWindow = (t) => {
  const p = paParts(t);
  const close = closeMinute(p.weekday, p.isoDate);
  return close !== null && p.minute >= 8 * 60 && p.minute < close;
};
/** `t` itself when inside the send window, else 08:00 Panamá of the next open day (ms). */
function windowAt(t) {
  const at = ms(t);
  if (inWindow(at)) return at;
  const p = paParts(at);
  if (closeMinute(p.weekday, p.isoDate) !== null && p.minute < 8 * 60) return dayStartPa(at) + 8 * H;
  for (let i = 1; i <= 400; i++) {
    const day = at + i * DAY;
    const q = paParts(day);
    if (closeMinute(q.weekday, q.isoDate) !== null) return dayStartPa(day) + 8 * H;
  }
  throw new Error("sin ventana de envío en 400 días");
}

// ── money in integer cents (sums only; the services own every money rule) ──────────────────────────────────────────
const cents = (x) => {
  const s = String(amountOf(x) ?? "0").trim();
  const neg = s.startsWith("-") || s.startsWith("−");
  const [i, f = ""] = s.replace(/^[-+−]/, "").split(".");
  const v = Number(i) * 100 + Number((f + "00").slice(0, 2));
  return neg ? -v : v;
};
const fromCents = (c) => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
const sumC = (xs, f) => xs.reduce((a, x) => a + cents(f(x)), 0);

// ── service shortcuts ────────────────────────────────────────────────────────────────────────────────────────────
const msgs = (query) => get(`${NOTIF}/api/v1/messages?${query}`);
const outbox = (base, subject) => get(`${base}/api/v1/dev/outbox?subject=${encodeURIComponent(subject)}&limit=100`);
const outboxRows = async (base, subject, pred = () => true) => listOf(await outbox(base, subject)).filter((r) => pred(r.payload ?? {}, r));
const factOutbox = (event, pred) => outboxRows(FACT, `facturacion.${event}.v1`, pred);
const notifOutbox = (event, pred) => outboxRows(NOTIF, `notificaciones.${event}.v1`, pred);
const mercOutbox = (event, pred) => outboxRows(MERC, `mercadeo.${event}.v1`, pred);
/** POST facturacion /dev/billing/run {at, accountId} (Phase-4 helper). */
const bill = async (accountId, at) => {
  const res = await post(`${FACT}/api/v1/dev/billing/run`, { at: iso(at), accountId });
  const failed = Object.entries(res?.stages ?? {}).filter(([, v]) => v === "error").map(([k]) => k);
  if (failed.length) throw new Error(`el barrido de facturación al ${pa(at)} falló en: ${failed.join(", ")}`);
  return res;
};
const billing = (accountId) => get(`${FACT}/api/v1/accounts/${accountId}/billing`);
const invoicesOf = async (accountId) => listOf(await get(`${FACT}/api/v1/invoices?accountId=${accountId}&limit=200`));
const invoice = (id) => get(`${FACT}/api/v1/invoices/${id}`);
const creditNotesOf = async (accountId) => listOf(await get(`${FACT}/api/v1/credit-notes?accountId=${accountId}`));
const accountMsgs = async (acc, code, corr) =>
  listOf(await msgs(`accountId=${acc}&templateCode=${code}&limit=100`)).filter((m) => !corr || Object.entries(corr).every(([k, v]) => m.correlation?.[k] === v));
const waitMsgs = (acc, code, corr, tries = 30) =>
  waitFor(async () => {
    const rows = await accountMsgs(acc, code, corr);
    return rows.length > 0 ? rows : undefined;
  }, tries);
const templateMsgs = async (code, limit = 200) => listOf(await msgs(`templateCode=${code}&limit=${limit}`));
const SENT = new Set(["sent", "delivered", "read"]);
const tokenOf = (url) => /[?&]token=([0-9a-f]+)/.exec(String(url ?? ""))?.[1];
const SETUP_LINK = /\/cobro-automatico\/([0-9a-f-]{36})\?token=([0-9a-f]{48})/;
const preview = (accountId, period) => get(`${REPORTES}/api/v1/dev/reports/preview?accountId=${accountId}&period=${period}`);
const ticketsOf = async (accountId) => listOf(await get(`${MESA}/api/v1/tickets?accountId=${accountId}&limit=100`));
// mercadeo
const mStatus = () => get(`${MERC}/api/v1/status`);
const sequences = async () => listOf(await get(`${MERC}/api/v1/sequences`));
const enrollmentsOf = async (sequenceId) => listOf(await get(`${MERC}/api/v1/sequences/${sequenceId}/enrollments`));
const marketingRun = (at) => post(`${MERC}/api/v1/dev/marketing/run`, { at: iso(at) });
const contactPoint = async (channel, address) => listOf(await get(`${MERC}/api/v1/contact-points?q=${encodeURIComponent(address)}&limit=50`)).find((c) => c.channel === channel && c.address === address);
const attributionOf = (leadId) => get(`${MERC}/api/v1/leads/${leadId}/attribution`);
const mercadeoMsgs = async () => templateMsgs("mercadeo_mensaje", 500);
// contabilidad
const cStatus = () => get(`${CONTA}/api/v1/status`);
const periods = async () => listOf(await get(`${CONTA}/api/v1/periods`));
const sourceDocs = async (status) => listOf(await get(`${CONTA}/api/v1/source-documents?status=${status}&limit=200`));
const entryDetail = (id) => get(`${CONTA}/api/v1/entries/${id}`);
/** Every entry (with lines and its source document) that has a line of the customer `accountId`. */
async function entriesOfAccount(accountId) {
  const page = await get(`${CONTA}/api/v1/entries?thirdParty=${accountId}&limit=200`);
  const out = [];
  for (const e of listOf(page)) out.push(await entryDetail(e.id));
  return out;
}
const balanced = (e) => {
  const d = sumC(e.lines ?? [], (l) => l.debit);
  const c = sumC(e.lines ?? [], (l) => l.credit);
  return d === c && d === cents(e.totalDebit) && cents(e.totalDebit) === cents(e.totalCredit) && d > 0;
};
const roleSum = (e, role, side) => sumC((e.lines ?? []).filter((l) => l.role === role), (l) => l[side]);
const fmtLines = (e) => (e.lines ?? []).map((l) => `${l.accountCode} ${l.role} ${cents(l.debit) > 0 ? `Dr ${l.debit}` : `Cr ${l.credit}`}`).join(" · ");

/** CSV download (raw bytes): BOM, CRLF, header, sha256, file name from content-disposition. */
async function csvGet(url) {
  const res = await fetch(url, { headers: { ...AUTH }, signal: AbortSignal.timeout(60_000) });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString("utf8");
  const disp = res.headers.get("content-disposition") ?? "";
  const fileName = /filename="?([^";]+)"?/.exec(disp)?.[1] ?? "";
  return {
    ok: res.ok,
    status: res.status,
    type: res.headers.get("content-type") ?? "",
    fileName,
    text,
    bom: text.charCodeAt(0) === 0xfeff,
    crlf: text.endsWith("\r\n") && !/[^\r]\n/.test(text),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    rows: parseCsv(text),
  };
}
/** RFC 4180 parser (quotes, doubled quotes, CRLF); strips the BOM. */
function parseCsv(text) {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") continue;
    else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
const HEADERS = {
  diario: "Fecha,Asiento,Período,Tipo,Documento,Número fiscal,Tercero,RUC,DV,Código de cuenta,Cuenta,Débito,Crédito,Descripción,Documento de prueba,Registro tardío",
  balance: "Código de cuenta,Cuenta,Tipo,Saldo inicial,Débitos,Créditos,Saldo final",
  mayor: "Fecha,Asiento,Documento,Tercero,RUC,DV,Descripción,Débito,Crédito,Saldo",
  itbms:
    "Mes de registro,Bloque,Mes del documento,Base gravable facturada,ITBMS facturado,Base acreditada (notas de crédito),ITBMS acreditado,Base neta,ITBMS neto de ventas,ITBMS retenido por tarjeta,ITBMS retenido por clientes,Documentos,Nota",
  detalle: "Fecha,Tipo,Número,Número fiscal,CUFE,Cliente,RUC,DV,Base gravable,ITBMS,Total,ITBMS esperado,Diferencia,Documento de prueba,Mes de registro,Registro tardío",
  cxc: "Cliente,RUC,DV,Saldo",
  atribucion: "Grupo,Leads,Visitas solicitadas,Cotizaciones,Contratos firmados,Mensualidad firmada,Facturado sin ITBMS,Cobrado",
};
const ITBMS_NOTE =
  "Resumen informativo de lo facturado. Pendiente revisión del contador. No incluye el ITBMS de compras (crédito fiscal). El ITBMS incluido en las comisiones de cobro no se separa.";
const headerOf = (csv) => (csv.rows[0] ?? []).join(",");

/** The ten dead-letter subjects (CONTRACT §3.7: dlq.contabilidad and dlq.mercadeo join the check; Phase 8: integraciones replaces monitoreo). */
const DLQ_SUBJECTS = [
  "dlq.catalogo",
  "dlq.ventas",
  "dlq.clientes",
  "dlq.mesa",
  "dlq.integraciones",
  "dlq.notificaciones",
  "dlq.facturacion",
  "dlq.reportes",
  "dlq.contabilidad",
  "dlq.mercadeo",
];
async function dlqCounts(jsm) {
  const info = await jsm.streams.info("VIJOR_DLQ", { subjects_filter: "dlq.>" });
  const subjects = info.state.subjects ?? {};
  return Object.fromEntries(DLQ_SUBJECTS.map((s) => [s, subjects[s] ?? 0]));
}
const fmtCounts = (c) =>
  Object.entries(c)
    .map(([s, n]) => `${s.slice(4)}=${n}`)
    .join(" ");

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
const C = periodOf(T0); // the current Panamá month: closed in step 8, reopened in step 13 (or in the finally)
const C1 = addPeriods(C, 1);
const CLOSE_AT = periodStart(C1) + 8 * H; // dev `at` of the close: day 1 of C+1, 08:00 Panamá
const LAST_DAY_C = isoDatePa(periodStart(C1) - 1);
const digits7 = (n) => String(n).slice(-7).padStart(7, "0");
const phoneA = "6" + digits7(T0);
const phoneB = "6" + digits7(T0 + 13);
const phoneC = "6" + digits7(T0 + 29);
const phoneD = "6" + digits7(T0 + 47); // D's account WhatsApp for the signature code (the lead itself is e-mail only)
const CAMPAIGN = `demo6-${stamp}`;
const CAMPAIGN2 = `demo6b-${stamp}`;
/** Leads and accounts of this run only: the segment prefix includes the stamp so earlier runs never join the audience. */
const RUN_PREFIX = `${HOLD_PREFIX}${stamp} `;
const LINK = "https://vijornetworks.com/soporte-ti";
const S = { flagsBefore: null, seqBefore: null, rolesBefore: null, closedC: false, reopenedC: false, campaigns: [], restored: false };
const A = { tag: "A", name: `Ana Demo6 ${stamp}`, company: `${RUN_PREFIX}A, S.A.`, phone: phoneA, email: `demo6a+${stamp}@vijor.test` };
const B = { tag: "B", name: `Beto Demo6 ${stamp}`, company: `${RUN_PREFIX}B, S.A.`, phone: phoneB, email: undefined };
const Cl = { tag: "C", name: `Carlos Demo6 ${stamp}`, phone: phoneC };
const D = { tag: "D", name: `Diana Demo6 ${stamp}`, company: `${RUN_PREFIX}D, S.A.`, email: `demo6d+${stamp}@vijor.test`, phone: phoneD };
const LEADS = [A, B, Cl, D];
const wa = (X) => `507${X.phone}`;

console.log("\nDemo de la Fase 6: contabilidad y mercadeo");
console.log(
  "Requisitos: los de pnpm demo:phase5 más contabilidad (3017) y mercadeo (3018) con AUTH_DISABLED=true y ENV_NAME=dev;\n" +
    "todos los modos simulados. El portal y la app de técnicos quedan apagados (RAM).",
);
console.log(`Corrida ${stamp} · inicio ${pa(T0)} · mes contable C = ${C} (se cierra con fecha ${pa(CLOSE_AT)} y se reabre al final)`);

step(0, "Servicios listos, modos simulados y estado inicial — /health/ready ×10 · /status · mes C · retenciones · fotos de flags, secuencias y conceptos");
ran.add(0);
let nc;
let jsm;
let dlqBefore;
const abort = async (msg, hint) => {
  console.log(`   \x1b[31m✗ ${msg}\x1b[0m`);
  if (hint) console.log(`   ${hint}`);
  console.log("   (la demo se detiene antes de crear datos)\n");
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
  ["contabilidad", CONTA],
  ["mercadeo", MERC],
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
let factStatus, notifStatus, contaStatus, mercStatus;
try {
  [factStatus, notifStatus, contaStatus, mercStatus] = await Promise.all([get(`${FACT}/api/v1/status`), get(`${NOTIF}/api/v1/status`), cStatus(), mStatus()]);
} catch (err) {
  await abort(`no se pudo leer /status: ${err instanceof Error ? err.message : String(err)}`);
}
if (notifStatus.whatsappMode !== "simulated" || notifStatus.emailMode !== "simulated") {
  await abort(`notificaciones no está en modo simulado (whatsapp=${notifStatus.whatsappMode}, email=${notifStatus.emailMode})`);
}
if (factStatus.envName !== "dev") await abort(`facturacion no está en dev (envName=${factStatus.envName})`);
if (factStatus.paymentsMode !== "simulated" || factStatus.pacMode !== "simulated") {
  await abort(`facturacion no está en modo simulado (pagos ${factStatus.paymentsMode}, PAC ${factStatus.pacMode})`);
}
if (factStatus.billingEnabled !== true) await abort("facturacion tiene BILLING_ENABLED=false: los pasos 6 y 9 no pueden facturar");
if (contaStatus.envName !== "dev") await abort(`contabilidad no está en dev (envName=${contaStatus.envName}): el cierre con fecha simulada no existe fuera de dev`);
if ((contaStatus.unmappedRoles ?? []).length > 0) {
  await abort(`contabilidad tiene conceptos sin cuenta: ${contaStatus.unmappedRoles.join(", ")}`, "Asígnales una cuenta en ERP › Contabilidad › Plan de cuentas (PUT /roles/:role) y corre la demo de nuevo.");
}
if (mercStatus.envName !== "dev") await abort(`mercadeo no está en dev (envName=${mercStatus.envName})`);
if (mercStatus.marketingEnabled !== true) await abort("mercadeo tiene MARKETING_ENABLED=false: no envía nada (vacío = true en dev)");
if (mercStatus.waTemplatesRequired !== false) await abort("mercadeo exige plantillas de Meta (MARKETING_WA_TEMPLATES_REQUIRED=true): en dev debe quedar vacío");
{
  const probe = await call("GET", `${CONTA}/api/v1/periods`).catch(() => ({ status: 0 }));
  if (probe.status === 401) await abort("contabilidad pide token (HTTP 401): pon AUTH_DISABLED=true en services/contabilidad/.env (solo dev)");
  const probe2 = await call("GET", `${MERC}/api/v1/sequences`).catch(() => ({ status: 0 }));
  if (probe2.status === 401) await abort("mercadeo pide token (HTTP 401): pon AUTH_DISABLED=true en services/mercadeo/.env (solo dev)");
}
try {
  const ps = await periods();
  const cRow = ps.find((p) => p.period === C);
  const pend = (await sourceDocs("pendiente")).filter((d) => d.period === C || String(d.documentDate ?? "").startsWith(C));
  if (cRow?.status === "cerrado" || pend.length > 0) {
    await abort(
      `el mes ${C} ${cRow?.status === "cerrado" ? "está cerrado" : `tiene ${pend.length} documento(s) pendiente(s)`}`,
      `Reabre el período ${C} con POST /periods/${C}/reopen o resuelve/descarta los pendientes en ERP › Contabilidad › Pendientes.`,
    );
  }
} catch (err) {
  await abort(`no se pudo leer los períodos de contabilidad: ${err instanceof Error ? err.message : String(err)}`);
}
try {
  nc = await connect({ servers: NATS_URL, name: "demo-phase6" });
  jsm = await nc.jetstreamManager();
  dlqBefore = await dlqCounts(jsm);
} catch (err) {
  await abort(`NATS ${NATS_URL}: ${err instanceof Error ? err.message : String(err)}`);
}
try {
  // runbook §5d: ventas quotes from its catalogue read model; republish so the quotes of steps 6 and 9 use today's prices
  await post(`${CATALOGO}/api/v1/admin/republish`);
  S.flagsBefore = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
  const seqs = await sequences();
  S.seq = Object.fromEntries(seqs.map((s) => [s.code, s]));
  if (!S.seq[S1_CODE] || !S.seq[S2_CODE]) await abort(`mercadeo no tiene las secuencias sembradas (${seqs.map((s) => s.code).join(", ") || "ninguna"})`);
  S.seqBefore = Object.fromEntries(seqs.map((s) => [s.code, s.active === true]));
  S.rolesBefore = listOf(await get(`${CONTA}/api/v1/roles`)).map((r) => ({ role: r.role, accountId: r.accountId ?? null, accountCode: r.accountCode }));
  if (S.rolesBefore.length !== 22) warn(`GET /roles devolvió ${S.rolesBefore.length} conceptos (se esperan 22)`);
  const held = await post(`${FACT}/api/v1/dev/billing/hold`, { on: true, companyPrefix: HOLD_PREFIX });
  if (!(held.companyPrefixes ?? []).includes(HOLD_PREFIX)) await abort(`facturacion no registró la retención "${HOLD_PREFIX}"`);
  const rep = await post(`${REPORTES}/api/v1/dev/reports/hold`, { prefix: HOLD_PREFIX });
  if (!(rep.holds?.prefixes ?? []).includes(HOLD_PREFIX)) await abort(`reportes no registró la retención "${HOLD_PREFIX}"`);
} catch (err) {
  await abort(`no se pudo tomar el estado inicial: ${err instanceof Error ? err.message : String(err)}`);
}
S.suppressions0 = notifStatus.suppressions ?? 0;
say(`notificaciones ${notifStatus.whatsappMode}/${notifStatus.emailMode} · facturacion pagos ${factStatus.paymentsMode}, PAC ${factStatus.pacMode} · DLQ previa: ${fmtCounts(dlqBefore)}`);
say(`contabilidad: ${contaStatus.chartAccounts ?? "—"} cuentas, conceptos sin cuenta 0, pendientes ${contaStatus.pendingDocuments ?? 0}, lag ${JSON.stringify(contaStatus.lag ?? {})} · mes ${C} abierto y sin pendientes`);
say(`mercadeo: envíos ${mercStatus.marketingEnabled ? "activos" : "desactivados"}, plantillas de Meta ${mercStatus.waTemplatesRequired ? "exigidas" : "no exigidas (dev)"}, ventana "${mercStatus.sendWindow ?? "—"}" · secuencias ${Object.entries(S.seqBefore).map(([k, v]) => `${k}=${v ? "activa" : "inactiva"}`).join(", ")}`);
say(`flags: ${S.flagsBefore.size} · retenciones "${HOLD_PREFIX}" en facturacion y reportes · segmento de la corrida "${RUN_PREFIX}"`);
if (!notifStatus.accountantEmail) warn("NOTIF_ACCOUNTANT_EMAIL sin configurar: los avisos al contador de los pasos 8 y 13 no se pueden verificar");
if (!notifStatus.marketingReplyTo) warn("sin NOTIF_MARKETING_REPLY_TO ni NOTIF_INTERNAL_EMAIL: los correos de mercadeo salen sin Reply-To");

// ── restore (step 13 and the finally, M14): idempotent ─────────────────────────────────────────────────────────────
async function restoreAll(n, label) {
  const done = [];
  if (S.closedC && !S.reopenedC) {
    const r = await call("POST", `${CONTA}/api/v1/periods/${C}/reopen`, { reason: "demo:phase6 — reapertura de limpieza en desarrollo" }).catch((e) => ({ ok: false, status: 0, body: String(e) }));
    if (r.ok || errCode(r.body) === "ya_abierto") {
      S.reopenedC = true;
      done.push(`${C} reabierto`);
    } else if (n !== undefined) check(false, `reabrir ${C}: HTTP ${r.status} ${detail(r.body)}`, n);
    else console.log(`   \x1b[31m✗ no se pudo reabrir ${C}: HTTP ${r.status} ${detail(r.body)} — reábrelo con POST /periods/${C}/reopen\x1b[0m`);
  }
  if (S.rolesBefore) {
    try {
      const now = listOf(await get(`${CONTA}/api/v1/roles`));
      for (const r of S.rolesBefore) {
        const cur = now.find((x) => x.role === r.role);
        if ((cur?.accountId ?? null) !== r.accountId) {
          await put(`${CONTA}/api/v1/roles/${r.role}`, { accountId: r.accountId });
          done.push(`concepto ${r.role} restaurado`);
        }
      }
    } catch (err) {
      console.log(`   \x1b[31m✗ restaurar conceptos: ${err instanceof Error ? err.message : String(err)}\x1b[0m`);
      if (n !== undefined) check(false, "restaurar los conceptos", n);
    }
  }
  if (S.seqBefore && S.seq) {
    for (const [code, active] of Object.entries(S.seqBefore)) {
      const id = S.seq[code]?.id;
      if (!id) continue;
      try {
        const cur = (await sequences()).find((s) => s.id === id);
        if (cur && cur.active !== active) {
          await post(`${MERC}/api/v1/sequences/${id}/${active ? "activate" : "deactivate"}`);
          done.push(`${code} ${active ? "activa" : "inactiva"}`);
        }
        // the run's enrolments still active (only when the sequence stays active: deactivating already stopped them)
        if (active) {
          const ids = new Set(LEADS.map((x) => x.leadId).filter(Boolean));
          for (const e of (await enrollmentsOf(id)).filter((x) => ids.has(x.leadId) && x.status === "activa")) {
            await call("POST", `${MERC}/api/v1/enrollments/${e.id}/stop`, { reason: "manual" });
            done.push(`inscripción ${e.id.slice(0, 8)} detenida`);
          }
        }
      } catch (err) {
        console.log(`   \x1b[31m✗ restaurar ${code}: ${err instanceof Error ? err.message : String(err)}\x1b[0m`);
        if (n !== undefined) check(false, `restaurar la secuencia ${code}`, n);
      }
    }
  }
  for (const id of S.campaigns) {
    const r = await call("GET", `${MERC}/api/v1/campaigns/${id}`).catch(() => ({ ok: false }));
    if (r.ok && !["terminada", "cancelada"].includes(r.body?.status)) {
      await call("POST", `${MERC}/api/v1/campaigns/${id}/cancel`).catch(() => undefined);
      done.push(`campaña ${r.body?.code} cancelada`);
    }
  }
  S.restored = true;
  if (label) say(`${label}: ${done.join(" · ") || "nada que restaurar"}`);
  return done;
}

/** quote → accept → OTP → sign for an existing lead (Phase-4/5 helpers); fills the account and its contracts. */
async function signFromLead(X, n, rucDigit) {
  const quote = await post(`${VENTAS}/api/v1/leads/${X.leadId}/quotes`, { supportPlanCode: "basico", users: 3 });
  const sent = await post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
  X.quoteId = quote.id;
  if (X.beforeAccept) await X.beforeAccept();
  const accepted = await post(`${VENTAS}/api/v1/quotes/${quote.id}/public/accept?token=${sent.token}`, {
    company: X.company,
    ruc: `155${stamp}${rucDigit}-1-2020`,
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
  const acc = need(await waitFor(async () => listOf(await get(`${CLIENTES}/api/v1/accounts`)).find((a) => a.company === X.company), 45), `la cuenta ${X.tag} en clientes`);
  const full = await get(`${CLIENTES}/api/v1/accounts/${acc.id}`);
  Object.assign(X, {
    salesContractId: accepted.contractId,
    contractNumber: contract.number,
    monthlyTotal: amountOf(contract.monthlyTotal ?? quote.monthlyTotal),
    accountId: acc.id,
    supportContractId: full.contracts?.find((c) => c.kind === "soporte")?.id,
  });
  check(X.accountId, `${X.tag}: cuenta creada en clientes`, n);
  return X;
}
/** Registers a test card through the medio_pago_solicitud link and the gateway simulator (Phase-4 helper). */
async function registerCard(X, n) {
  need(await waitFor(async () => (await billing(X.accountId)).subscriptions?.[0], 60), `la suscripción de ${X.tag} en facturacion`);
  const rows = need(await waitMsgs(X.accountId, "medio_pago_solicitud"), `medio_pago_solicitud de ${X.tag}`);
  const link = rows.map((m) => SETUP_LINK.exec(m.body ?? "")).find(Boolean);
  const setup = need(link ? { id: link[1], token: link[2] } : undefined, `el enlace /cobro-automatico de ${X.tag}`);
  const started = await call("POST", `${FACT}/api/v1/public/payment-setups/${setup.id}/start?token=${setup.token}`, { gateway: "tarjeta", consent: true }, { "user-agent": USER_AGENT });
  check(started.ok && started.body?.sessionId, `${X.tag}: sesión de prueba de tarjeta (HTTP ${started.status} ${started.ok ? started.body?.mode : detail(started.body)})`, n);
  await post(`${FACT}/api/v1/dev/pagos/sessions/${started.body.sessionId}/complete`, { outcome: "aprobado", behaviour: "aprobar" });
  const ok = await waitFor(async () => ((await billing(X.accountId)).methods ?? []).some((m) => m.isDefault && m.status === "activo"), 20);
  check(ok, `${X.tag}: tarjeta de prueba activa y predeterminada`, n);
}
/** First invoice (alta) issued and charged by card; returns { inv, pay } (pay = pago.registrado payload). */
async function billAndPay(X, n) {
  await bill(X.accountId, Date.now() + MIN);
  const first = need(await waitFor(async () => (await invoicesOf(X.accountId))[0], 20), `la primera factura de ${X.tag}`);
  const inv = await invoice(first.id);
  const pay = need(await waitFor(async () => (await factOutbox("pago.registrado", (p) => p.invoiceId === inv.id))[0]?.payload, 30), `el pago con tarjeta de ${inv.number}`);
  check(pay.channel === "tarjeta" && pay.kind === "automatico" && pay.partial === false, `${inv.number}: pago tarjeta automático por el total (es ${pay.channel}/${pay.kind}, parcial ${pay.partial})`, n);
  return { inv: await invoice(inv.id), pay };
}

try {
  await runStep(1, "Origen de cada lead — dos formularios del sitio con primer y último contacto, uno sin origen y un WhatsApp entrante", async () => {
    for (const code of [S1_CODE, S2_CODE]) await post(`${MERC}/api/v1/sequences/${S.seq[code].id}/activate`);
    const now = new Date();
    const form = (X, attribution) => ({
      kind: "contacto",
      name: X.name,
      company: X.company,
      ...(X.email ? { email: X.email } : {}),
      ...(X.leadPhone ? { phone: X.leadPhone } : {}),
      message: "Quiero información de soporte de TI para mi oficina.",
      need: "soporte",
      consent: true,
      turnstileToken: process.env.TURNSTILE_TOKEN ?? "demo",
      ...(attribution ? { attribution } : {}),
    });
    A.leadPhone = A.phone;
    B.leadPhone = B.phone;
    const attrA = {
      source: "facebook",
      medium: "social",
      landingPath: "/soporte-ti",
      at: now.toISOString(),
      firstTouch: { source: "google", medium: "cpc", campaign: CAMPAIGN, landingPath: "/", at: new Date(now.getTime() - 3 * DAY).toISOString() },
    };
    const attrB = { referrer: "https://www.google.com/", landingPath: "/", at: now.toISOString(), firstTouch: { referrer: "https://www.google.com/", landingPath: "/", at: now.toISOString() } };
    for (const [X, attr] of [
      [A, attrA],
      [B, attrB],
      [D, undefined],
    ]) {
      const r = await call("POST", `${WEB}/api/leads`, form(X, attr), { "user-agent": USER_AGENT });
      check(r.status === 201 && r.body?.id, `${X.tag}: formulario del sitio → lead (HTTP ${r.status} ${r.ok ? "" : detail(r.body)})`, 1);
      X.leadId = r.body?.id;
      X.leadAt = Date.now();
    }
    const inbound = await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { from: wa(Cl), text: "Hola, quiero información de soporte para mi oficina", name: Cl.name });
    Cl.firstMessageId = inbound.messageId;
    const cLead = await waitFor(async () => listOf(await get(`${VENTAS}/api/v1/leads?limit=100`)).find((l) => l.source === "whatsapp" && String(l.phone ?? "").endsWith(Cl.phone)), 30);
    check(cLead, "C: WhatsApp de un número desconocido → lead de ventas (origen whatsapp)", 1);
    Cl.leadId = cLead?.id;
    Cl.leadAt = Date.now();
    const vA = await get(`${VENTAS}/api/v1/leads/${need(A.leadId, "el lead A")}`);
    check(vA.attribution?.firstTouch?.source === "google" && vA.attribution?.source === "facebook", `ventas guarda primer contacto ${vA.attribution?.firstTouch?.source ?? "—"}/${vA.attribution?.firstTouch?.medium ?? "—"} y último ${vA.attribution?.source ?? "—"}/${vA.attribution?.medium ?? "—"}`, 1);
    const want = [
      [A, "pagado", "redes_sociales", CAMPAIGN],
      [B, "busqueda_organica", undefined, undefined],
      [Cl, "whatsapp", undefined, undefined],
      [D, "directo", undefined, undefined],
    ];
    for (const [X, first, last, campaign] of want) {
      if (!X.leadId) continue;
      const at = await waitFor(() => attributionOf(X.leadId), 30);
      X.attribution = at;
      check(at?.firstChannel === first, `${X.tag}: primer contacto ${at?.firstChannelLabel ?? at?.firstChannel ?? "—"} (${first})`, 1);
      if (last) check(at?.lastChannel === last, `${X.tag}: último contacto ${at?.lastChannel ?? "—"} (${last})`, 1);
      if (campaign) check(at?.firstCampaign === campaign, `${X.tag}: campaña del primer contacto ${at?.firstCampaign ?? "—"} (${campaign})`, 1);
    }
    const s1 = S.seq[S1_CODE].id;
    const enrolled = await waitFor(async () => {
      const rows = await enrollmentsOf(s1);
      const mine = LEADS.map((X) => rows.find((e) => e.leadId === X.leadId && e.status === "activa"));
      return mine.every(Boolean) ? mine : undefined;
    }, 30);
    check(enrolled, `los cuatro leads inscritos en ${S1_CODE} (iniciaron el contacto)`, 1);
    if (enrolled) LEADS.forEach((X, i) => (X.s1 = enrolled[i]));
    say(
      `A ${A.attribution?.firstChannelLabel ?? "—"} → ${A.attribution?.lastChannelLabel ?? "—"} (campaña ${A.attribution?.firstCampaign ?? "—"}) · B ${B.attribution?.firstChannelLabel ?? "—"} · C ${Cl.attribution?.firstChannelLabel ?? "—"} · D ${D.attribution?.firstChannelLabel ?? "—"} · primer paso ${pa(enrolled?.[0]?.nextAt)}`,
    );
  });

  await runStep(2, "Secuencia de seguimiento — primer paso dentro del horario de envío; B responde y su secuencia se detiene", async () => {
    need(LEADS.every((X) => X.s1), "las inscripciones del paso 1");
    const leadMax = Math.max(...LEADS.map((X) => X.leadAt));
    S.run2 = windowAt(leadMax + 25 * H);
    const res = await marketingRun(S.run2);
    say(`barrido al ${pa(S.run2)}: vencidas ${res.enrollments?.due ?? "—"}, enviadas ${res.enrollments?.sent ?? "—"}, omitidas ${JSON.stringify(res.enrollments?.skipped ?? {})}`);
    const sent = await waitFor(async () => {
      const rows = await mercadeoMsgs();
      const mine = LEADS.map((X) => rows.find((m) => m.correlation?.leadId === X.leadId && m.variables?.sequenceCode === S1_CODE));
      return mine.every((m) => m && SENT.has(m.status)) ? mine : undefined;
    }, 45);
    check(sent, "paso 1 enviado a A, B, C y D (mercadeo_mensaje, estado sent)", 2);
    if (sent) {
      const [mA, mB, mC, mD] = sent;
      check([mA, mB, mC].every((m) => m.channel === "whatsapp") && mD.channel === "email", `canales: A ${mA.channel}, B ${mB.channel}, C ${mC.channel}, D ${mD.channel} (WhatsApp ×3 y correo)`, 2);
      check(sent.every((m) => /^[0-9a-f-]{36}$/.test(m.correlation?.sendId ?? "")), "cada mensaje lleva correlation.sendId", 2);
      check([mA, mB, mC].every((m) => String(m.body).includes("responde BAJA.")), "el WhatsApp termina con «Si no quieres recibir más mensajes como este, responde BAJA.»", 2);
      check(/\/preferencias\/[0-9a-f]{48}/.test(mD.body ?? ""), "el correo de D trae el enlace /preferencias/<token>", 2);
      if (notifStatus.marketingReplyTo) check(mD.variables?.headers?.["Reply-To"], `el correo de D lleva Reply-To (${mD.variables?.headers?.["Reply-To"] ? "sí" : "no"})`, 2);
      const enviado = await waitFor(async () => {
        const rows = await notifOutbox("mensaje.enviado", (p) => sent.some((m) => m.correlation?.sendId === p.correlation?.sendId));
        return rows.length >= 4 ? rows : undefined;
      }, 30);
      check(enviado, `notificaciones.mensaje.enviado con correlation.sendId para los cuatro (${enviado?.length ?? 0})`, 2);
      say(`A: "${firstLine(mA.body)}"`);
    }
    await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { from: wa(B), text: "Sí, llámenme mañana a las 10, por favor.", name: B.name });
    const stopped = await waitFor(async () => (await enrollmentsOf(S.seq[S1_CODE].id)).find((e) => e.id === B.s1.id && e.status === "detenida"), 30);
    check(stopped?.stopReason === "respondio", `B respondió → inscripción detenida ${stopped?.stopReason ?? "—"} (respondio)`, 2);
  });

  await runStep(3, "BAJA por WhatsApp de alguien que no es cliente — confirmación, sin ticket ni lead; segundo paso solo para A y D", async () => {
    need(Cl.leadId && Cl.s1, "el lead C (paso 1)");
    const evBefore = ((await get(`${VENTAS}/api/v1/leads/${Cl.leadId}`)).events ?? []).length;
    const leadsBefore = listOf(await get(`${VENTAS}/api/v1/leads?limit=200`)).filter((l) => String(l.phone ?? "").endsWith(Cl.phone)).length;
    const baja = await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { from: wa(Cl), text: "BAJA", name: Cl.name });
    const pref = await waitFor(async () => (await notifOutbox("preferencia.cambiada", (p) => p.messageId === baja.messageId))[0]?.payload, 20);
    check(pref && pref.keyword === "baja" && pref.forwardedToSupport === false, `notificaciones.preferencia.cambiada {keyword ${pref?.keyword ?? "—"}, forwardedToSupport ${pref?.forwardedToSupport}} (false)`, 3);
    await sleep(2000);
    const recibido = await notifOutbox("whatsapp.recibido", (p) => p.messageId === baja.messageId);
    check(recibido.length === 0, `sin notificaciones.whatsapp.recibido para ese mensaje (hay ${recibido.length})`, 3);
    const conf = await waitFor(async () => (await templateMsgs("baja_confirmada")).find((m) => String(m.toAddr ?? m.to ?? "").endsWith(Cl.phone)), 20);
    check(conf, "baja_confirmada en cola para C", 3);
    const st = await get(`${NOTIF}/api/v1/status`);
    check((st.suppressions ?? 0) > S.suppressions0, `lista de supresión de notificaciones ${S.suppressions0} → ${st.suppressions}`, 3);
    S.suppressions1 = st.suppressions;
    const cp = await waitFor(async () => {
      const x = await contactPoint("whatsapp", wa(Cl));
      return x?.status === "baja" ? x : undefined;
    }, 20);
    check(cp, `mercadeo: el WhatsApp de C queda en baja (${cp?.status ?? "—"})`, 3);
    const e = await waitFor(async () => (await enrollmentsOf(S.seq[S1_CODE].id)).find((x) => x.id === Cl.s1.id && x.status === "detenida"), 20);
    check(e?.stopReason === "baja", `inscripción de C detenida ${e?.stopReason ?? "—"} (baja)`, 3);
    const evAfter = ((await get(`${VENTAS}/api/v1/leads/${Cl.leadId}`)).events ?? []).length;
    const leadsAfter = listOf(await get(`${VENTAS}/api/v1/leads?limit=200`)).filter((l) => String(l.phone ?? "").endsWith(Cl.phone)).length;
    check(evAfter === evBefore && leadsAfter === leadsBefore, `ventas: ni lead nuevo ni evento en la línea de tiempo de C (eventos ${evBefore} → ${evAfter}, leads ${leadsBefore} → ${leadsAfter})`, 3);
    const leadMax = Math.max(...LEADS.map((X) => X.leadAt));
    S.run3 = windowAt(leadMax + 73 * H);
    const res = await marketingRun(S.run3);
    say(`barrido al ${pa(S.run3)}: enviadas ${res.enrollments?.sent ?? "—"}, detenidas ${JSON.stringify(res.enrollments?.stopped ?? {})}`);
    const second = await waitFor(async () => {
      const rows = (await mercadeoMsgs()).filter((m) => m.variables?.sequenceCode === S1_CODE);
      const per = (X) => rows.filter((m) => m.correlation?.leadId === X.leadId).length;
      return per(A) === 2 && per(D) === 2 ? { a: per(A), b: per(B), c: per(Cl), d: per(D) } : undefined;
    }, 30);
    check(second && second.b === 1 && second.c === 1, `paso 2 solo para A y D (mensajes A ${second?.a ?? "—"}, B ${second?.b ?? "—"}, C ${second?.c ?? "—"}, D ${second?.d ?? "—"})`, 3);
    const done = await waitFor(async () => {
      const rows = await enrollmentsOf(S.seq[S1_CODE].id);
      const xs = [A, D].map((X) => rows.find((r) => r.id === X.s1.id));
      return xs.every((x) => x?.status === "completada") ? xs : undefined;
    }, 20);
    check(done, "inscripciones de A y D completadas", 3);
    say(`C: "${firstLine(conf?.body)}"`);
  });

  await runStep(4, "Campaña promocional con autorización — una persona, un canal; aprobación del administrador; UTM y pie de baja", async () => {
    need(A.leadId && D.leadId, "los leads A y D");
    const evidence = `Lo pidió por correo el ${isoDatePa(Date.now())} (demo:phase6)`;
    for (const [ch, addr] of [
      ["whatsapp", wa(A)],
      ["email", A.email],
      ["email", D.email],
    ]) {
      const cp = need(await contactPoint(ch, addr), `el contacto ${ch} ${addr}`);
      const r = await post(`${MERC}/api/v1/contact-points/${cp.id}/opt-in`, { evidence });
      check(r.status === "aceptado", `autorización registrada para ${ch} …${addr.slice(-12)} (${r.status})`, 4);
    }
    const created = await post(`${MERC}/api/v1/campaigns`, { code: CAMPAIGN, name: `Demo Fase 6 ${stamp}`, channels: ["whatsapp", "email"], segment: { kind: "leads", companyPrefix: RUN_PREFIX } });
    S.campaigns.push(created.id);
    S.c1 = created;
    await put(`${MERC}/api/v1/campaigns/${created.id}/messages/whatsapp`, { body: `Hola, {{nombre}}: te contamos cómo cuidamos las computadoras de oficinas como la tuya. Conoce más aquí: ${LINK}` });
    await put(`${MERC}/api/v1/campaigns/${created.id}/messages/email`, {
      subject: "Novedades de soporte de TI — Vijor Networks",
      body: `Hola, {{nombre}}:\n\nTe contamos cómo cuidamos las computadoras de oficinas como {{empresa}}. Conoce más aquí: ${LINK}\n\nEquipo de Vijor Networks`,
    });
    S.T4 = windowAt(Date.now() + 2 * MIN);
    const pv = await post(`${MERC}/api/v1/campaigns/${created.id}/preview`, { at: iso(S.T4) });
    const ex = pv.excluded ?? {};
    check(pv.audience?.whatsapp === 1 && pv.audience?.email === 1, `audiencia WhatsApp ${pv.audience?.whatsapp} (A) y correo ${pv.audience?.email} (D)`, 4);
    check(ex.otro_canal === 1, `excluido otro_canal ${ex.otro_canal} (el correo de A: una persona, un canal)`, 4);
    check(ex.sin_consentimiento >= 1, `excluido sin_consentimiento ${ex.sin_consentimiento} (B)`, 4);
    check((pv.warnings ?? []).length === 0, `sin advertencias de promesas (${(pv.warnings ?? []).join(" | ") || "ninguna"})`, 4);
    say(`C (lead de WhatsApp sin empresa) no entra en el segmento "${RUN_PREFIX}"; su baja se prueba en los pasos 3 y 5 · excluidos ${JSON.stringify(ex)}`);
    const early = await call("POST", `${MERC}/api/v1/campaigns/${created.id}/schedule`, { at: iso(S.T4) });
    check(early.status === 409 && errCode(early.body) === "no_aprobada", `programar sin aprobar → 409 no_aprobada (HTTP ${early.status} ${errCode(early.body) ?? ""})`, 4);
    const ap = await post(`${MERC}/api/v1/campaigns/${created.id}/approve`);
    check(ap.status === "aprobada", `aprobada por el administrador (${ap.status})`, 4);
    const sc = await post(`${MERC}/api/v1/campaigns/${created.id}/schedule`, { at: iso(S.T4) });
    check(sc.status === "programada", `programada para el ${pa(S.T4)} (${sc.status})`, 4);
    const res = await marketingRun(S.T4);
    say(`barrido al ${pa(S.T4)}: ${JSON.stringify(res.campaigns ?? [])}`);
    const sends = need(
      await waitFor(async () => {
        const rows = listOf(await get(`${MERC}/api/v1/campaigns/${created.id}/sends`)).filter((r) => r.sendId);
        return rows.length >= 2 ? rows : undefined;
      }, 30),
      "los envíos de la campaña",
    );
    check(sends.length === 2, `exactamente dos envíos (hay ${sends.length}: ${sends.map((s) => `${s.channel} ${s.status ?? "—"}`).join(", ")})`, 4);
    const sA = sends.find((s) => s.channel === "whatsapp" && s.address === wa(A));
    const sD = sends.find((s) => s.channel === "email" && s.address === D.email);
    check(sA && sD, "A por WhatsApp y D por correo", 4);
    const m = await waitFor(async () => {
      const rows = await mercadeoMsgs();
      const x = rows.find((r) => r.correlation?.sendId === sA?.sendId);
      const y = rows.find((r) => r.correlation?.sendId === sD?.sendId);
      return x && y ? { x, y } : undefined;
    }, 30);
    if (m) {
      check(String(m.x.body).includes(`utm_source=whatsapp&utm_medium=mensaje&utm_campaign=${CAMPAIGN}`), "el enlace del WhatsApp lleva utm_source=whatsapp&utm_medium=mensaje&utm_campaign", 4);
      const url = m.y.variables?.unsubscribeUrl ?? "";
      D.token = /\/preferencias\/([0-9a-f]{48})$/.exec(url)?.[1];
      check(D.token, `variables.unsubscribeUrl = …/preferencias/<token> (${url.replace(/[0-9a-f]{48}$/, "<token>") || "—"})`, 4);
      check(String(m.y.body).includes("aceptaste recibir novedades de Vijor Networks") && String(m.y.body).trimEnd().endsWith("Vijor Networks, S.A."), "el correo termina con el pie promocional", 4);
      const h = m.y.variables?.headers ?? {};
      check(String(h["List-Unsubscribe"] ?? "").includes("/api/preferencias/") && h["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click", "cabeceras List-Unsubscribe y List-Unsubscribe-Post", 4);
      if (notifStatus.marketingReplyTo) check(h["Reply-To"], "cabecera Reply-To (buzón de ventas)", 4);
      say(`WhatsApp a A: "${firstLine(m.x.body)}"`);
    } else check(false, "los mensajes mercadeo_mensaje de la campaña en notificaciones", 4);
  });

  await runStep(5, "Baja por correo — enlace /preferencias, supresión en notificaciones y límite semanal por persona", async () => {
    need(D.token && S.T4, "el token del correo de D (paso 4)");
    const view = await get(`${MERC}/api/v1/public/preferences/${D.token}`);
    check(view.channel === "email" && /^d\*\*\*@/.test(view.masked ?? ""), `dirección enmascarada ${view.masked ?? "—"}`, 5);
    const out = await post(`${MERC}/api/v1/public/preferences/${D.token}/opt-out`);
    check(out.status === "baja", `opt-out → ${out.status}`, 5);
    const cp = await contactPoint("email", D.email);
    check(cp?.status === "baja", `el correo de D queda en baja (${cp?.status ?? "—"})`, 5);
    const ev = await waitFor(async () => (await mercOutbox("consentimiento.cambiado", (p) => p.contactPointId === cp?.id && p.status === "baja"))[0]?.payload, 20);
    check(ev?.source === "enlace_correo", `mercadeo.consentimiento.cambiado {baja, ${ev?.source ?? "—"}}`, 5);
    const sup = await waitFor(async () => {
      const st = await get(`${NOTIF}/api/v1/status`);
      return (st.suppressions ?? 0) > (S.suppressions1 ?? S.suppressions0) ? st.suppressions : undefined;
    }, 20);
    check(sup, `notificaciones suprime el correo (${S.suppressions1 ?? "—"} → ${sup ?? "—"})`, 5);
    const c2 = await post(`${MERC}/api/v1/campaigns`, { code: CAMPAIGN2, name: `Demo Fase 6 segunda ${stamp}`, channels: ["whatsapp", "email"], segment: { kind: "leads", companyPrefix: RUN_PREFIX } });
    S.campaigns.push(c2.id);
    await put(`${MERC}/api/v1/campaigns/${c2.id}/messages/whatsapp`, { body: "Hola, {{nombre}}: otra novedad de Vijor Networks." });
    await put(`${MERC}/api/v1/campaigns/${c2.id}/messages/email`, { subject: "Otra novedad — Vijor Networks", body: "Hola, {{nombre}}:\n\nOtra novedad de Vijor Networks.\n\nEquipo de Vijor Networks" });
    const pv = await post(`${MERC}/api/v1/campaigns/${c2.id}/preview`, { at: iso(windowAt(S.T4 + MIN)) });
    const ex = pv.excluded ?? {};
    check(ex.limite_frecuencia === 2, `excluidos por límite de frecuencia ${ex.limite_frecuencia} (WhatsApp y correo de A: por persona)`, 5);
    check(ex.baja >= 1, `excluido baja ${ex.baja} (correo de D)`, 5);
    check((pv.audience?.whatsapp ?? 0) + (pv.audience?.email ?? 0) === 0, `nadie más recibe la segunda campaña (audiencia ${JSON.stringify(pv.audience)})`, 5);
    const cancelled = await post(`${MERC}/api/v1/campaigns/${c2.id}/cancel`);
    check(cancelled.status === "cancelada", `segunda campaña cancelada (${cancelled.status})`, 5);
  });

  await runStep(6, "De lead a contrato pagado — cotización, firma, factura y cobro; atribución a la campaña; BAJA de un cliente abre ticket", async () => {
    need(A.leadId, "el lead A");
    const s2 = S.seq[S2_CODE].id;
    A.beforeAccept = async () => {
      const e = await waitFor(async () => (await enrollmentsOf(s2)).find((x) => x.leadId === A.leadId && x.status === "activa"), 30);
      check(e, `cotización enviada → A inscrito en ${S2_CODE}`, 6);
      A.s2 = e;
    };
    await signFromLead(A, 6, 1);
    const s2Stop = await waitFor(async () => (await enrollmentsOf(s2)).find((x) => x.id === A.s2?.id && x.status === "detenida"), 30);
    check(s2Stop?.stopReason === "cotizacion_aceptada", `${S2_CODE} de A detenida ${s2Stop?.stopReason ?? "—"} (cotizacion_aceptada)`, 6);
    await registerCard(A, 6);
    const { inv, pay } = await billAndPay(A, 6);
    A.inv = inv;
    A.pay = pay;
    check(inv.status === "pagada", `${inv.number} ${inv.status} · total $${amountOf(inv.total)}`, 6);
    const netC = cents(inv.subtotal) - cents(inv.discount);
    const from = isoDatePa(T0);
    const to = isoDatePa(Date.now());
    const row = await waitFor(async () => {
      const r = await get(`${MERC}/api/v1/attribution?model=primer&by=campana&from=${from}&to=${to}`);
      const x = listOf(r).find((y) => y.key === CAMPAIGN);
      return x && x.contracts === 1 && cents(x.collected) === cents(pay.amount) && cents(x.invoicedNet) === netC ? x : undefined;
    }, 45);
    const last = row ?? listOf(await get(`${MERC}/api/v1/attribution?model=primer&by=campana&from=${from}&to=${to}`)).find((y) => y.key === CAMPAIGN);
    check(row, `primer contacto, campaña ${CAMPAIGN}: contratos ${last?.contracts ?? "—"} (1), facturado sin ITBMS $${amountOf(last?.invoicedNet) ?? "—"} ($${fromCents(netC)}), cobrado $${amountOf(last?.collected) ?? "—"} ($${amountOf(pay.amount)})`, 6);
    check(last && cents(last.signedMonthly) === cents(A.monthlyTotal), `mensualidad firmada $${amountOf(last?.signedMonthly) ?? "—"} = contrato $${A.monthlyTotal}`, 6);
    const ult = listOf(await get(`${MERC}/api/v1/attribution?model=ultimo&by=canal&from=${from}&to=${to}`)).find((y) => y.key === "redes_sociales");
    check(ult && ult.contracts >= 1, `último contacto, canal redes_sociales: contratos ${ult?.contracts ?? "—"} (≥ 1)`, 6);
    const csv = await csvGet(`${MERC}/api/v1/attribution.csv?model=primer&by=campana&from=${from}&to=${to}`);
    check(csv.ok && csv.bom && headerOf(csv) === HEADERS.atribucion && csv.rows.some((r) => r[0] === "TOTAL"), `attribution.csv: BOM ${csv.bom}, encabezado ${headerOf(csv) === HEADERS.atribucion ? "exacto" : "distinto"}, fila TOTAL (${csv.fileName || "—"})`, 6);
    // B1: BAJA from a customer's number still reaches support (soporte_whatsapp_ilimitado) and gets no baja_confirmada
    const confBefore = (await templateMsgs("baja_confirmada")).filter((m) => String(m.toAddr ?? m.to ?? "").endsWith(A.phone)).length;
    const baja = await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { from: wa(A), text: "Baja", name: A.name });
    const pref = await waitFor(async () => (await notifOutbox("preferencia.cambiada", (p) => p.messageId === baja.messageId))[0]?.payload, 20);
    check(pref?.forwardedToSupport === true && pref?.matchedAccountId === A.accountId, `preferencia.cambiada {forwardedToSupport ${pref?.forwardedToSupport}, cuenta ${pref?.matchedAccountId === A.accountId ? "A" : "—"}}`, 6);
    const rec = await waitFor(async () => (await notifOutbox("whatsapp.recibido", (p) => p.messageId === baja.messageId))[0]?.payload, 20);
    check(rec?.matchedAccountId === A.accountId, "whatsapp.recibido emitido para ese mensaje (cuenta A)", 6);
    const ticket = await waitFor(async () => (await ticketsOf(A.accountId)).find((t) => t.channel === "whatsapp"), 30);
    check(ticket, `mesa abrió el ticket ${ticket?.number ?? "—"} para A desde ese WhatsApp`, 6);
    A.ticket = ticket;
    await sleep(2000);
    const confAfter = (await templateMsgs("baja_confirmada")).filter((m) => String(m.toAddr ?? m.to ?? "").endsWith(A.phone)).length;
    check(confAfter === confBefore, `sin baja_confirmada para A (${confBefore} → ${confAfter})`, 6);
    say(`${A.contractNumber}: ${A.company} · ${inv.number} $${amountOf(inv.total)} pagada con tarjeta · campaña ${CAMPAIGN}: 1 contrato, cobrado $${amountOf(last?.collected) ?? "—"} · BAJA de cliente → ticket ${ticket?.number ?? "—"}`);
  });

  await runStep(7, "Asientos automáticos e idempotentes — factura y pago de A; reenvío por NATS sin efecto; cuentas por cobrar", async () => {
    need(A.inv && A.pay, "la factura y el pago de A (paso 6)");
    const keyInv = `factura:${A.inv.id}`;
    const keyPay = `pago:${A.pay.paymentId}`;
    const both = await waitFor(async () => {
      const es = await entriesOfAccount(A.accountId);
      const i = es.filter((e) => e.kind === "automatico" && e.sourceDocument?.businessKey === keyInv);
      const p = es.filter((e) => e.kind === "automatico" && e.sourceDocument?.businessKey === keyPay);
      return i.length > 0 && p.length > 0 ? { i, p } : undefined;
    }, 45);
    need(both, "los asientos de la factura y del pago de A (45 s)");
    const [ei] = both.i;
    const [ep] = both.p;
    check(both.i.length === 1 && both.p.length === 1, `un asiento por documento (factura ${both.i.length}, pago ${both.p.length})`, 7);
    check(ei.businessKey === `asiento:${keyInv}#1` && ep.businessKey === `asiento:${keyPay}#1`, `claves de negocio de los asientos: ${ei.businessKey ?? "—"} · ${ep.businessKey ?? "—"} (asiento:<documento>#1)`, 7);
    check(balanced(ei) && balanced(ep), `asientos cuadrados (${ei.number} $${ei.totalDebit} · ${ep.number} $${ep.totalDebit})`, 7);
    const inv = A.inv;
    check(roleSum(ei, "cxc_clientes", "debit") === cents(inv.total), `factura: Dr cuentas por cobrar ${fromCents(roleSum(ei, "cxc_clientes", "debit"))} = total ${amountOf(inv.total)}`, 7);
    check(roleSum(ei, "itbms_por_pagar", "credit") === cents(inv.itbms), `factura: Cr ITBMS por pagar ${fromCents(roleSum(ei, "itbms_por_pagar", "credit"))} = ${amountOf(inv.itbms)}`, 7);
    const revenue = (ei.lines ?? []).filter((l) => l.role.startsWith("ingreso_")).reduce((a, l) => a + cents(l.credit), 0);
    check(revenue === cents(inv.subtotal), `factura: Cr ingresos ${fromCents(revenue)} = subtotal ${amountOf(inv.subtotal)}`, 7);
    const p = A.pay;
    check(roleSum(ep, "por_liquidar_tarjeta", "debit") === cents(p.amount) && roleSum(ep, "cxc_clientes", "credit") === cents(p.amount), `pago: Dr fondos por liquidar (tarjeta) / Cr cuentas por cobrar ${amountOf(p.amount)}`, 7);
    check(roleSum(ep, "comisiones_cobro", "debit") === cents(p.feeEstimated), `pago: Dr comisión estimada ${amountOf(p.feeEstimated)}`, 7);
    check(roleSum(ep, "itbms_retenido_tarjeta", "debit") === cents(p.itbmsWithheld), `pago: Dr ITBMS retenido por el adquirente ${amountOf(p.itbmsWithheld)}`, 7);
    check(roleSum(ep, "por_liquidar_tarjeta", "credit") === cents(p.feeEstimated) + cents(p.itbmsWithheld), "pago: Cr fondos por liquidar = comisión + retención (agregado)", 7);
    check([...ei.lines, ...ep.lines].every((l) => l.accountCode && l.accountName), "cada línea guarda código y nombre de la cuenta", 7);
    check((ei.lines ?? []).some((l) => l.thirdPartyName), `tercero en la factura: ${(ei.lines ?? []).find((l) => l.thirdPartyName)?.thirdPartyName ?? "—"}`, 7);
    say(`${ei.number}: ${fmtLines(ei)}`);
    say(`${ep.number}: ${fmtLines(ep)}`);
    // republish the same factura.emitida with a fresh envelope id and the original occurredAt (minor 22)
    const row = need((await factOutbox("factura.emitida", (x) => x.invoiceId === A.inv.id))[0], "el evento facturacion.factura.emitida de A");
    const docBefore = (await sourceDocs("contabilizado")).find((d) => d.businessKey === keyInv);
    const notifBefore = (await accountMsgs(A.accountId, "factura_emitida", { invoiceId: A.inv.id })).length;
    const repBefore = (await preview(A.accountId, C))?.invoices?.issued?.length;
    const envelope = {
      id: randomUUID(),
      type: "facturacion.factura.emitida",
      version: 1,
      occurredAt: row.occurredAt,
      tenantId: "vijor",
      producer: "facturacion",
      correlationId: row.correlationId ?? randomUUID(),
      actor: { kind: "system" },
      payload: row.payload,
    };
    await nc.jetstream().publish("facturacion.factura.emitida.v1", JSONCodec().encode(envelope), { msgID: envelope.id });
    await sleep(5000);
    const es2 = await entriesOfAccount(A.accountId);
    const again = es2.filter((e) => e.kind === "automatico" && e.sourceDocument?.businessKey === keyInv);
    check(again.length === 1 && again[0].id === ei.id && again[0].businessKey === `asiento:${keyInv}#1`, `reenvío con id nuevo: sigue un solo asiento (${again.length}, ${again[0]?.businessKey ?? "—"})`, 7);
    const docAfter = (await sourceDocs("contabilizado")).find((d) => d.businessKey === keyInv);
    check(docBefore && docAfter && docAfter.entryId === docBefore.entryId && docAfter.attempts === docBefore.attempts, "el documento fuente no cambió", 7);
    const notifAfter = (await accountMsgs(A.accountId, "factura_emitida", { invoiceId: A.inv.id })).length;
    check(notifAfter === notifBefore, `notificaciones no repitió el aviso de factura (${notifBefore} → ${notifAfter})`, 7);
    const repAfter = (await preview(A.accountId, C))?.invoices?.issued?.length;
    check(repAfter === repBefore, `reportes cuenta las mismas facturas de ${C} (${repBefore ?? "—"} → ${repAfter ?? "—"})`, 7);
    const cxc = await get(`${CONTA}/api/v1/reports/receivables`);
    const mine = listOf(cxc).find((r) => r.accountId === A.accountId);
    check(!mine || cents(mine.balance) === 0, `cuentas por cobrar: A sin saldo (${mine ? amountOf(mine.balance) : "sin fila"})`, 7);
  });

  await runStep(8, `Cierre del período ${C} — fecha simulada ${isoDatePa(CLOSE_AT)} 8:00; segundo cierre rechazado; aviso al contador`, async () => {
    const t = Date.now() - 2000;
    let r;
    for (let i = 0; i < 8; i++) {
      r = await call("POST", `${CONTA}/api/v1/periods/${C}/close`, { at: iso(CLOSE_AT) });
      if (r.ok || errCode(r.body) !== "datos_en_camino") break;
      say(`facturación aún entrega movimientos (datos_en_camino); se intenta de nuevo (${i + 1}/8)`);
      await sleep(5000);
    }
    if (r.ok) S.closedC = true;
    check(r.ok && r.body?.status === "cerrado", `${C} cerrado (HTTP ${r.status} ${r.ok ? r.body?.status : detail(r.body)})`, 8);
    const again = await call("POST", `${CONTA}/api/v1/periods/${C}/close`, { at: iso(CLOSE_AT) });
    check(again.status === 409 && errCode(again.body) === "ya_cerrado", `segundo cierre → 409 ya_cerrado (HTTP ${again.status} ${errCode(again.body) ?? ""})`, 8);
    const ev = await waitFor(async () => (await outboxRows(CONTA, "contabilidad.periodo.cerrado.v1", (p) => p.period === C))[0]?.payload, 20);
    check(ev && ev.debit?.amount === ev.credit?.amount, `contabilidad.periodo.cerrado {${ev?.entries ?? "—"} asientos, débitos $${ev?.debit?.amount ?? "—"} = créditos $${ev?.credit?.amount ?? "—"}}`, 8);
    const mail = await waitFor(async () => (await templateMsgs("contabilidad_periodo_cerrado")).find((m) => ms(m.at ?? m.createdAt) >= t && (!notifStatus.accountantEmail || String(m.toAddr ?? m.to ?? "") === ACCOUNTANT)), 30);
    check(mail, `contabilidad_periodo_cerrado en cola${notifStatus.accountantEmail ? ` para ${ACCOUNTANT}` : ""}`, 8);
    if (mail) say(`"${mail.subject ?? firstLine(mail.body)}"`);
  });

  await runStep(9, `Documentos tardíos y concepto sin cuenta — D firma y paga en ${C} (cerrado) → ${C1}; nota de crédito espera su cuenta`, async () => {
    need(D.leadId && S.closedC, `el lead D y el cierre de ${C}`);
    const ncRole = need(S.rolesBefore.find((r) => r.role === "nc_garantia"), "el concepto nc_garantia");
    await put(`${CONTA}/api/v1/roles/nc_garantia`, { accountId: null });
    say("concepto nc_garantia sin cuenta (PUT /roles/nc_garantia {accountId: null})");
    await signFromLead(D, 9, 2);
    await registerCard(D, 9);
    const { inv, pay } = await billAndPay(D, 9);
    D.inv = inv;
    D.pay = pay;
    const cancelInstant = Math.min(Date.now() + 10 * MIN, periodStart(C1) - 2 * H);
    const cancel = await post(`${CLIENTES}/api/v1/dev/contracts/${need(D.supportContractId, "el contrato de soporte de D")}/cancel`, { at: iso(cancelInstant), reason: "Demo Fase 6: cancelación dentro de la garantía" });
    check(cancel.withinGuarantee === true, `cancelación dentro de la garantía (exit ${cancel.exit ?? "—"})`, 9);
    await waitFor(async () => {
      const v = await billing(D.accountId);
      const comp = v.subscriptions?.flatMap((s) => s.components ?? []).find((c) => c.contractId === D.supportContractId);
      return comp?.cancelledAt || comp?.effectiveEndAt || comp?.status === "terminado";
    }, 45);
    await bill(D.accountId, cancelInstant + H);
    const cn = need(await waitFor(async () => (await creditNotesOf(D.accountId)).find((x) => x.reason === "garantia" && x.status === "emitida"), 30), "la nota de crédito de garantía de D");
    D.cn = cn;
    const refund = await waitFor(async () => (await factOutbox("reembolso.procesado", (p) => p.creditNoteId === cn.id))[0]?.payload, 30);
    check(refund?.status === "aprobado", `reembolso ${refund?.status ?? "—"} de ${cn.number}`, 9);
    const pend = await waitFor(async () => (await sourceDocs("pendiente")).find((d) => d.kind === "nota_credito" && d.customerAccountId === D.accountId), 45);
    check(pend?.errorCode === "rol_sin_cuenta" && (pend?.missingRoles ?? []).includes("nc_garantia"), `${cn.number} pendiente ${pend?.errorCode ?? "—"} (falta ${(pend?.missingRoles ?? []).join(", ") || "—"})`, 9);
    if (notifStatus.internalWhatsapp || notifStatus.internalEmail) {
      const alert = await waitFor(async () => (await templateMsgs("contabilidad_asiento_pendiente")).find((m) => String(m.body).includes(cn.number)), 30);
      check(alert, `aviso interno contabilidad_asiento_pendiente (${alert?.channel ?? "—"}): "${firstLine(alert?.body)}"`, 9);
    } else warn("NOTIF_INTERNAL_* sin configurar: el aviso interno del documento pendiente no se puede verificar");
    await put(`${CONTA}/api/v1/roles/nc_garantia`, { accountId: ncRole.accountId });
    let posted = await waitFor(async () => (await sourceDocs("contabilizado")).find((d) => d.id === pend?.id), 20);
    if (!posted && pend) {
      await call("POST", `${CONTA}/api/v1/source-documents/${pend.id}/retry`);
      posted = await waitFor(async () => (await sourceDocs("contabilizado")).find((d) => d.id === pend.id), 20);
    }
    check(posted, `concepto asignado de nuevo → ${cn.number} contabilizado`, 9);
    const es = await waitFor(async () => {
      const xs = (await entriesOfAccount(D.accountId)).filter((e) => e.kind === "automatico");
      const kinds = new Set(xs.map((e) => e.sourceDocument?.kind));
      return ["factura", "pago", "nota_credito", "reembolso"].every((k) => kinds.has(k)) ? xs : undefined;
    }, 45);
    check(es, "asientos de D: factura, pago, nota de crédito y reembolso", 9);
    if (es) {
      const ok = es.every((e) => e.period === C1 && e.late === true && String(e.documentDate ?? "").startsWith(C) && balanced(e));
      check(ok, `todos en ${C1}, tardíos, con fecha de documento en ${C} y cuadrados (${es.map((e) => `${e.sourceDocument?.kind} ${e.period}${e.late ? " tardío" : ""} doc ${e.documentDate}`).join(" · ")})`, 9);
      D.cnEntry = es.find((e) => e.sourceDocument?.kind === "nota_credito");
      const rf = es.find((e) => e.sourceDocument?.kind === "reembolso");
      check(rf && roleSum(rf, "por_liquidar_tarjeta", "credit") === cents(refund?.amount), `reembolso aprobado: Cr fondos por liquidar (tarjeta) ${amountOf(refund?.amount) ?? "—"}`, 9);
    }
    const cxc = await get(`${CONTA}/api/v1/reports/receivables`);
    const mine = listOf(cxc).find((r) => r.accountId === D.accountId);
    check(!mine || cents(mine.balance) === 0, `cuentas por cobrar: D sin saldo (${mine ? amountOf(mine.balance) : "sin fila"})`, 9);
    const tb = await get(`${CONTA}/api/v1/reports/trial-balance?from=${C1}&to=${C1}`);
    const td = sumC(tb.rows ?? [], (r) => r.debit);
    const tc = sumC(tb.rows ?? [], (r) => r.credit);
    check(td === tc && td > 0, `balance de comprobación de ${C1} cuadrado (débitos $${fromCents(td)} = créditos $${fromCents(tc)})`, 9);
    say(`${D.company}: ${inv.number} $${amountOf(inv.total)} · ${cn.number} $${amountOf(cn.total)} · reembolso ${refund?.status ?? "—"} — todo registrado en ${C1} como tardío`);
  });

  await runStep(10, "Corrección por reverso — reverso y nuevo asiento en el período original abierto; los asientos no se editan", async () => {
    const orig = need(D.cnEntry, "el asiento de la nota de crédito de D (paso 9)");
    const r = await post(`${CONTA}/api/v1/entries/${orig.id}/reverse`, { reason: "demo:phase6 — se vuelve a contabilizar con las cuentas actuales", repost: true });
    const rev = r.reversal;
    const rep = r.repost;
    check(rev?.kind === "reverso" && rev?.period === orig.period && rev?.entryDate === orig.entryDate, `reverso ${rev?.number ?? "—"} en ${rev?.period ?? "—"} con fecha ${rev?.entryDate ?? "—"} (la del original)`, 10);
    check(rep && rep.kind === "automatico" && rep.period === orig.period, `nuevo asiento ${rep?.number ?? "—"} en ${rep?.period ?? "—"}`, 10);
    const origKey = orig.businessKey ?? "";
    check(
      rev?.businessKey === `reverso:${orig.id}` && /#1$/.test(origKey) && rep?.businessKey === origKey.replace(/#1$/, "#2"),
      `claves: reverso ${rev?.businessKey ?? "—"} (reverso:<asiento>), nuevo ${rep?.businessKey ?? "—"} (${origKey ? origKey.replace(/#1$/, "#2") : "—"})`,
      10,
    );
    if (rev?.id) {
      const full = await entryDetail(rev.id);
      const swapped = (full.lines ?? []).every((l) => {
        const o = (orig.lines ?? []).find((x) => x.role === l.role && x.accountCode === l.accountCode && cents(x.debit) === cents(l.credit) && cents(x.credit) === cents(l.debit));
        return Boolean(o);
      });
      check(swapped && balanced(full), "el reverso invierte débitos y créditos línea por línea y cuadra", 10);
    }
    const after = await entryDetail(orig.id);
    check(after.reversedBy === rev?.id && JSON.stringify(after.lines) === JSON.stringify(orig.lines), "el original queda igual, marcado como revertido", 10);
    const p = await call("PATCH", `${CONTA}/api/v1/entries/${orig.id}`, { memo: "x" });
    const d = await call("DELETE", `${CONTA}/api/v1/entries/${orig.id}`);
    check(p.status === 404 && d.status === 404, `no hay ruta para editar ni borrar asientos (PATCH ${p.status}, DELETE ${d.status})`, 10);
    const twice = await call("POST", `${CONTA}/api/v1/entries/${orig.id}/reverse`, { reason: "demo:phase6 — segundo intento de reverso", repost: false });
    check(twice.status === 409 && errCode(twice.body) === "ya_revertido", `revertir otra vez → 409 ya_revertido (HTTP ${twice.status} ${errCode(twice.body) ?? ""})`, 10);
    if (rev?.id) {
      const rr = await call("POST", `${CONTA}/api/v1/entries/${rev.id}/reverse`, { reason: "demo:phase6 — revertir el reverso", repost: false });
      check(rr.status === 409 && errCode(rr.body) === "es_reverso", `revertir el reverso → 409 es_reverso (HTTP ${rr.status} ${errCode(rr.body) ?? ""})`, 10);
    }
  });

  await runStep(11, `Exportación al contador — diario, balance, mayor, ITBMS, ITBMS por documento y cuentas por cobrar de ${C}`, async () => {
    need(S.closedC, `el cierre de ${C}`);
    const cxcCode = S.rolesBefore.find((r) => r.role === "cxc_clientes")?.accountCode;
    const q = `from=${C}&to=${C}`;
    const files = {
      diario: await csvGet(`${CONTA}/api/v1/exports/journal.csv?${q}`),
      itbms: await csvGet(`${CONTA}/api/v1/exports/itbms.csv?${q}`),
      detalle: await csvGet(`${CONTA}/api/v1/exports/itbms-detalle.csv?${q}`),
      balance: await csvGet(`${CONTA}/api/v1/exports/trial-balance.csv?${q}`),
      mayor: await csvGet(`${CONTA}/api/v1/exports/ledger.csv?account=${need(cxcCode, "la cuenta de cuentas por cobrar")}&${q}`),
      cxc: await csvGet(`${CONTA}/api/v1/exports/cxc.csv?at=${LAST_DAY_C}`),
    };
    for (const [k, f] of Object.entries(files)) {
      check(f.ok && /text\/csv/.test(f.type) && f.bom && f.crlf && headerOf(f) === HEADERS[k], `${f.fileName || k}: HTTP ${f.status}, BOM ${f.bom}, CRLF ${f.crlf}, encabezado ${headerOf(f) === HEADERS[k] ? "exacto" : `«${headerOf(f).slice(0, 60)}…»`}`, 11);
    }
    const jr = files.diario.rows.slice(1).filter((r) => r.length > 12);
    const jd = sumC(jr, (r) => r[11]);
    const jc = sumC(jr, (r) => r[12]);
    check(jd === jc && jd > 0, `diario de ${C}: Σ Débito $${fromCents(jd)} = Σ Crédito $${fromCents(jc)} (${jr.length} líneas)`, 11);
    for (const k of ["diario", "itbms", "detalle"]) check(!files[k].fileName.includes("-provisional"), `${files[k].fileName}: no provisional (${C} cerrado)`, 11);
    const again = { diario: await csvGet(`${CONTA}/api/v1/exports/journal.csv?${q}`), itbms: await csvGet(`${CONTA}/api/v1/exports/itbms.csv?${q}`), detalle: await csvGet(`${CONTA}/api/v1/exports/itbms-detalle.csv?${q}`) };
    for (const k of Object.keys(again)) check(again[k].sha256 === files[k].sha256, `${files[k].fileName}: misma huella en la segunda descarga (${files[k].sha256.slice(0, 12)}…)`, 11);
    const hist = listOf(await get(`${CONTA}/api/v1/exports`));
    for (const k of Object.keys(again)) {
      const rows = hist.filter((h) => h.fileName === files[k].fileName);
      check(rows.length >= 2 && rows[0].changedSinceLast === false, `historial: ${files[k].fileName} sin «Cambió desde la descarga anterior» (${rows.length} filas)`, 11);
    }
    const ps = await periods();
    const firstP = ps.map((p) => p.period).sort()[0] ?? C;
    const openBefore = ps.some((p) => p.period >= firstP && p.period <= C && p.status !== "cerrado");
    for (const k of ["balance", "mayor", "cxc"]) {
      check(files[k].fileName.includes("-provisional") === openBefore, `${files[k].fileName}: provisional ${files[k].fileName.includes("-provisional")} (hay un mes ≤ ${C} abierto: ${openBefore})`, 11);
    }
    const det = files.detalle.rows;
    const num = det[0]?.indexOf("Número") ?? 2;
    check(det.some((r) => r[num] === A.inv?.number), `ITBMS por documento de ${C} incluye ${A.inv?.number ?? "—"}`, 11);
    check(!det.some((r) => r[num] === D.inv?.number || r[num] === D.cn?.number), `y no los documentos tardíos de D (${D.inv?.number ?? "—"}, ${D.cn?.number ?? "—"})`, 11);
    const noteCol = files.itbms.rows[0]?.indexOf("Nota") ?? 12;
    check(files.itbms.rows.slice(1).every((r) => r[noteCol] === ITBMS_NOTE) && files.itbms.rows.length > 1, "la nota del ITBMS en cada fila", 11);
    const q1 = `from=${C1}&to=${C1}`;
    const it1 = await csvGet(`${CONTA}/api/v1/exports/itbms.csv?${q1}`);
    const d1 = await csvGet(`${CONTA}/api/v1/exports/itbms-detalle.csv?${q1}`);
    check(it1.fileName.includes("-provisional") && d1.fileName.includes("-provisional"), `${C1} abierto: ${it1.fileName} y ${d1.fileName} provisionales`, 11);
    const late = it1.rows.find((r) => r[1] === "Documentos tardíos" && (r[2] === C || r[2].includes(C)));
    check(late && Number(late[11]) >= 2, `${C1}: fila «Documentos tardíos» con mes del documento ${C} (${late ? `${late[11]} documentos, base $${late[3]}` : "no está"})`, 11);
    const lateCol = d1.rows[0]?.indexOf("Registro tardío") ?? 15;
    const dNums = [D.inv?.number, D.cn?.number];
    const dRows = d1.rows.filter((r) => dNums.includes(r[num]));
    check(dRows.length === 2 && dRows.every((r) => r[lateCol] === "sí"), `detalle de ${C1}: factura y nota de crédito de D con Registro tardío = sí (${dRows.length})`, 11);
    say(`${Object.values(files).map((f) => `${f.fileName} (${f.rows.length - 1} filas)`).join(" · ")}`);
  });

  await runStep(12, "Regla de oro — ningún flag cambió; ninguna promesa nueva", async () => {
    const now = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
    const changed = [...new Set([...now.keys(), ...S.flagsBefore.keys()])].filter((k) => now.get(k) !== S.flagsBefore.get(k));
    check(changed.length === 0 && now.size === S.flagsBefore.size, `GET /flags igual que en el paso 0 (${now.size} flags${changed.length ? `; cambiaron ${changed.join(", ")}` : ""})`, 12);
    const bad = [...now.keys()].filter((k) => /contab|mercad/.test(k));
    check(bad.length === 0, `ningún flag de contabilidad o mercadeo (${bad.join(", ") || "ninguno"})`, 12);
    say("Fase 6 no publica promesas nuevas.");
  });

  await runStep(13, `Limpieza y cartas muertas — reabrir ${C}, restaurar secuencias y conceptos, cancelar contratos, DLQ`, async () => {
    const t = Date.now() - 2000;
    if (S.closedC && !S.reopenedC) {
      const r = await call("POST", `${CONTA}/api/v1/periods/${C}/reopen`, { reason: "demo:phase6 — reapertura de limpieza en desarrollo" });
      if (r.ok) S.reopenedC = true;
      check(r.ok && r.body?.status === "abierto", `${C} reabierto (HTTP ${r.status} ${r.ok ? r.body?.status : detail(r.body)})`, 13);
      const msg = await waitFor(async () => (await templateMsgs("contabilidad_periodo_reabierto")).find((m) => ms(m.at ?? m.createdAt) >= t), 30);
      check(msg, `contabilidad_periodo_reabierto en cola (${msg?.channel ?? "—"})`, 13);
    }
    await restoreAll(13, "restaurado");
    const seqs = await sequences();
    check(seqs.every((s) => S.seqBefore[s.code] === undefined || s.active === S.seqBefore[s.code]), `secuencias como al inicio (${seqs.map((s) => `${s.code}=${s.active ? "activa" : "inactiva"}`).join(", ")})`, 13);
    const roles = listOf(await get(`${CONTA}/api/v1/roles`));
    check(S.rolesBefore.every((r) => (roles.find((x) => x.role === r.role)?.accountId ?? null) === r.accountId), "conceptos y cuentas como al inicio", 13);
    for (const X of [A, D].filter((x) => x.accountId)) {
      const open = (await attempt(13, `tickets abiertos de ${X.tag}`, () => get(`${MESA}/api/v1/tickets?accountId=${X.accountId}&open=true&limit=50`))) ?? [];
      for (const tk of listOf(open)) await call("POST", `${MESA}/api/v1/tickets/${tk.id}/resolve`, { resolutionCode: "no_procede", note: "fin de la demo" });
      const contracts = (await attempt(13, `contratos de ${X.tag}`, async () => (await get(`${CLIENTES}/api/v1/accounts/${X.accountId}`)).contracts)) ?? [];
      for (const c of contracts.filter((x) => x.status !== "cancelado")) {
        const r = await call("POST", `${CLIENTES}/api/v1/contracts/${c.id}/cancel`, { reason: "fin de la demo" });
        check(r.ok || r.status === 409, `cancelar ${c.number ?? c.id}: HTTP ${r.status} ${detail(r.body)}`, 13);
      }
    }
    const pAfter = (await periods()).find((p) => p.period === C);
    check(!pAfter || pAfter.status === "abierto", `${C} queda abierto (${pAfter?.status ?? "sin fila"})`, 13);
    await sleep(3000);
    const dlqAfter = await dlqCounts(jsm);
    S.grown = DLQ_SUBJECTS.filter((s) => dlqAfter[s] > dlqBefore[s]);
    for (const s of S.grown) check(false, `${s}: ${dlqBefore[s]} → ${dlqAfter[s]} mensajes (revisa /tmp/${s.slice(4)}.log)`, 13);
    if (S.grown.length === 0) say(`DLQ sin mensajes nuevos (${fmtCounts(dlqAfter)})`);
  });
} finally {
  if (!S.restored || (S.closedC && !S.reopenedC)) {
    console.log("\n   restauración final (finally):");
    S.restored = false;
    await restoreAll(undefined, "restaurado").catch((err) => console.log(`   \x1b[31m✗ restauración: ${err instanceof Error ? err.message : String(err)}\x1b[0m`));
  }
  if (nc) await nc.close().catch(() => undefined);
}

const verified = Array.from({ length: TOTAL_STEPS }, (_, i) => i).filter(passed).length;
if (failures.size > 0) {
  console.log("\nPasos con fallas:");
  for (const [n, labels] of [...failures.entries()]) for (const label of labels) console.log(`   [${n}] ${label}`);
}
console.log(`\nFase 6: ${verified}/${TOTAL_STEPS} pasos verificados${(S.grown ?? []).length > 0 ? " · la DLQ creció" : ""}.\n`);
process.exit(verified === TOTAL_STEPS && (S.grown ?? []).length === 0 ? 0 : 1);
