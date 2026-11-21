#!/usr/bin/env node
// Guided demo of amendment A1 (market-study corrections; AMENDMENT-A1-CONTRACT §6.6): catalogue v2, the site before
// the flags, a plan quote with its price snapshot, the signature with its full evidence and the signed copy, extra
// visits accepted / rejected / unanswered / cancelled, a security incident with its 72-hour notices, a 7-hour link
// outage reported by Vijor NetOps with claim number and credit request (Phase 8: NetOps owns the carrier claim and the
// customer notices; the ERP keeps the ticket and the note, and bills nothing for it), the renewal notice once per
// contract, the KPIs and the breach list, and the two A1 flags whose control A1 builds switched ON only when proven.
// Needs (as demo:phase3): stack up (core + auth + pdf); catalogo 3010, ventas 3011, clientes 3012, mesa 3013,
// integraciones 3014 (NETOPS_MODE=simulated) and notificaciones 3015 with AUTH_DISABLED=true (dev), both notification
// modes simulated (N30) and NOTIF_INTERNAL_*; web 3100; the A1 catalogue seed already run (deploy order D38).
// Exit code: 0 = 10/10 steps verified and no new dead letters; 1 = a check failed or VIJOR_DLQ grew; 2 = a
// precondition of step [0] failed (nothing was created).
import { createHash } from "node:crypto";

import { connect } from "nats";

const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const VENTAS = process.env.VENTAS_URL ?? "http://localhost:3011";
const CLIENTES = process.env.CLIENTES_URL ?? "http://localhost:3012";
const MESA = process.env.MESA_URL ?? "http://localhost:3013";
const INTEGRACIONES = process.env.INTEGRACIONES_URL ?? "http://localhost:3014";
const NOTIF = process.env.NOTIFICACIONES_URL ?? "http://localhost:3015";
const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
/** apps/web ISR interval: export the web's value; the page poll of step [10] ends as soon as the promises show. */
const REVALIDATE_SECONDS = Number(process.env.REVALIDATE_SECONDS ?? 300) || 300;
const AUTH = process.env.TOKEN ? { authorization: `Bearer ${process.env.TOKEN}` } : {};
const USER_AGENT = "VijorDemoA1/1.0 (pnpm demo:a1)";

// ── helpers (as in phase3.mjs): step, say, call, json, waitFor, check, runStep, msgs, outbox, DLQ ─────────────────
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const say = (msg) => console.log(`   ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36);

/** fetch with a 30-s timeout; never throws on an HTTP status (the caller decides). */
async function call(method, url, body, extraHeaders = {}) {
  const headers = { ...AUTH, ...extraHeaders };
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
      [b.errors?.[0]?.code ?? b.errors?.[0]?.path, b.errors?.[0]?.message ?? b.detail ?? b.message]
        .filter(Boolean)
        .join(" ") || JSON.stringify(b).slice(0, 200)
    );
  }
  return String(b ?? "").slice(0, 200);
};
/** The parsed body, or an Error naming the call (query strings stripped: public links carry tokens). */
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
/** ≤ `tries` × 1 s; an error counts as "not yet". A timeout returns undefined. */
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
const pa = (iso) => (iso ? fmt.format(new Date(iso)) : "—");
const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000; // UTC-5 all year, no DST
const periodOf = (at) => new Date(new Date(at).getTime() - PANAMA_OFFSET_MS).toISOString().slice(0, 7);
const H = 60 * 60 * 1000;
const DAY = 24 * H;
const money2 = (v) => (v === null || v === undefined || v === "" ? null : Number(v).toFixed(2));
const amountOf = (m) => (m && typeof m === "object" ? m.amount : m);
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const firstLine = (s) => {
  const line = String(s ?? "").split("\n")[0];
  return line.length > 130 ? `${line.slice(0, 130)}…` : line;
};
const CHANNEL_LABEL = { whatsapp: "WhatsApp", email: "correo" };
const listOf = (b) => (Array.isArray(b) ? b : (b?.items ?? []));
/** Visible text of server-rendered HTML: React's text separators removed and the common entities decoded. */
const pageText = (html) =>
  String(html ?? "")
    .replace(/<!--.*?-->/gs, "")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/ /g, " ");
const fetchHtml = (path) =>
  fetch(`${WEB}${path}`, { signal: AbortSignal.timeout(30_000) })
    .then((r) => r.text())
    .catch(() => "");

/** notificaciones message log, newest first. */
const msgs = (query) => get(`${NOTIF}/api/v1/messages?${query}`);
/** Recent outbox rows of one subject (GET <svc>/api/v1/dev/outbox, admin + dev only, N23). */
const outbox = (base, subject) =>
  get(`${base}/api/v1/dev/outbox?subject=${encodeURIComponent(subject)}&limit=100`);

/** Dead letters per service (kit subject dlq.<SERVICE_NAME>). */
const DLQ_SUBJECTS = [
  "dlq.catalogo",
  "dlq.ventas",
  "dlq.clientes",
  "dlq.mesa",
  "dlq.integraciones",
  "dlq.notificaciones",
];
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

/** The six A1 flags (contract §0.4). The first four stay OFF in A1; the last two are switched by step [10]. */
const A1_LOCKED_FLAGS = ["precio_congelado_12m", "salida_por_sla", "respaldo_probado_mensual", "mfa_cuentas"];
const A1_PROVEN_FLAGS = [
  ["visita_adicional_cotizada", 5],
  ["aviso_incidentes_seguridad", 6],
];
/** Phase 8 (ADR-0016): the other promises whose control is Vijor NetOps' (respaldo_probado_mensual is listed above). */
const NETOPS_FLAGS = [
  "monitoreo_antivirus",
  "respaldo_nube",
  "internet_lo_resolvemos",
  "confidencialidad_bitacora",
  "usuario_adicional_automatico",
];
const CONECTA_NAME = "Conecta: internet gestionado por sede"; // A2 (2026-11-21)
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
const phone = "6" + String(Date.now()).slice(-7); // unique per run
const t0 = new Date().toISOString();
const S = { visits: [], tickets: [] }; // what the steps hand to each other

console.log("\nDemo de la enmienda A1: correcciones del estudio de mercado");
console.log(
  "Requisitos: los de pnpm demo:phase3 (servicios con AUTH_DISABLED=true, notificaciones simulado con NOTIF_INTERNAL_*,\n" +
    "web 3100 con REVALIDATE_SECONDS bajo en dev) y el seed A1 de catalogo ya corrido (después de ventas A1).",
);
console.log(
  `Corrida ${stamp} · WhatsApp del cliente ${phone.slice(0, 4)}-${phone.slice(4)} · inicio ${pa(t0)}`,
);

step(0, "servicios listos, modos simulados y dead letters previas — /health/ready ×7 · /status · VIJOR_DLQ");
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
const web = await call("GET", `${WEB}/`).catch(() => ({ status: 0 }));
if (web.status !== 200) notReady.push(`web (${web.status || "sin respuesta"})`);
if (notReady.length > 0) await abort(`servicios sin respuesta: ${notReady.join(", ")}`);
let notifStatus;
let intStatus;
try {
  [notifStatus, intStatus] = await Promise.all([
    get(`${NOTIF}/api/v1/status`),
    get(`${INTEGRACIONES}/api/v1/status`),
  ]);
} catch (err) {
  await abort(`no se pudo leer /status: ${err instanceof Error ? err.message : String(err)}`);
}
if (notifStatus.whatsappMode !== "simulated" || notifStatus.emailMode !== "simulated") {
  await abort(
    `notificaciones no está en modo simulado (whatsapp=${notifStatus.whatsappMode}, email=${notifStatus.emailMode}): la demo usa números sintéticos (N30)`,
  );
}
if (intStatus.mode !== "simulated" || intStatus.devTools !== true)
  await abort(`integraciones sin el simulador de Vijor NetOps (mode=${intStatus.mode}): /dev/netops/* responde 403 (paso 7)`);
let jsm;
let dlqBefore;
try {
  nc = await connect({ servers: NATS_URL, name: "demo-a1" });
  jsm = await nc.jetstreamManager();
  dlqBefore = await dlqCounts(jsm);
} catch (err) {
  await abort(`NATS ${NATS_URL}: ${err instanceof Error ? err.message : String(err)}`);
}
// ventas must quote with the catalogue in force: catalogo POST /admin/republish rebuilds ventas' read models
try {
  const drift = async () => {
    const [plans, sold] = await Promise.all([
      get(`${CATALOGO}/api/v1/plans`),
      get(`${VENTAS}/api/v1/catalog`),
    ]);
    const known = new Map((sold?.plans ?? []).map((p) => [p.code, p]));
    return plans
      .filter((p) => p.price !== null && p.price !== undefined)
      .filter((p) => {
        const v = known.get(p.code);
        return (
          !v ||
          money2(v.price) !== money2(p.price) ||
          v.visitsIncluded !== p.visitsIncluded ||
          v.name !== p.name
        );
      })
      .map((p) => p.code);
  };
  let d = await drift();
  if (d.length > 0) {
    say(`\x1b[33mventas cotiza con otro catálogo (${d.join(", ")}): se republica el catálogo\x1b[0m`);
    await post(`${CATALOGO}/api/v1/admin/republish`);
    d = (await waitFor(async () => ((await drift()).length === 0 ? [] : undefined))) ?? (await drift());
    if (d.length > 0) await abort(`ventas no tomó el catálogo republicado (${d.join(", ")})`);
  }
} catch (err) {
  await abort(
    `no se pudo comparar el catálogo de ventas: ${err instanceof Error ? err.message : String(err)}`,
  );
}
say(`servicios y sitio listos · modos simulados · DLQ previa: ${fmtCounts(dlqBefore)}`);
if (!notifStatus.internalWhatsapp || !notifStatus.internalEmail) {
  say(
    "\x1b[33maviso: NOTIF_INTERNAL_WHATSAPP o NOTIF_INTERNAL_EMAIL sin configurar: el paso 6 no podrá verificar las alertas internas\x1b[0m",
  );
}

await runStep(1, "catálogo v2 — GET /plans · /addons · /flags (catalogo)", async () => {
  const [plans, addons, flags] = await Promise.all([
    get(`${CATALOGO}/api/v1/plans`),
    get(`${CATALOGO}/api/v1/addons`),
    get(`${CATALOGO}/api/v1/flags`),
  ]);
  const plan = (code) => plans.find((p) => p.code === code);
  for (const [code, price] of [
    ["basico", "150.00"],
    ["negocio", "375.00"],
    ["empresa", "550.00"],
    ["conecta", "79.00"],
  ]) {
    check(money2(plan(code)?.price) === price, `${code} $${price} (es ${plan(code)?.price ?? "—"})`, 1);
  }
  const conecta = plan("conecta");
  check(
    conecta?.name === CONECTA_NAME,
    `Conecta se llama "${CONECTA_NAME}" (es "${conecta?.name ?? "—"}")`,
    1,
  );
  check(
    typeof conecta?.description === "string" && conecta.description.length > 0,
    "Conecta tiene descripción",
    1,
  );
  const addon = (code) => addons.find((a) => a.code === code);
  const user = addon("usuario_adicional");
  const visit = addon("visita_adicional");
  check(
    money2(user?.price) === "20.00" && user?.billing === "mensual",
    `usuario_adicional $20.00 mensual (es ${user?.price} ${user?.billing})`,
    1,
  );
  check(
    money2(visit?.price) === "40.00" && visit?.billing === "unico",
    `visita_adicional $40.00 único (es ${visit?.price} ${visit?.billing})`,
    1,
  );
  S.flags = new Map(flags.map((f) => [f.key, f.implemented]));
  for (const k of A1_LOCKED_FLAGS)
    check(S.flags.get(k) === false, `flag ${k} existe y está OFF (es ${S.flags.get(k)})`, 1);
  for (const [k] of A1_PROVEN_FLAGS) {
    check(S.flags.has(k), `flag ${k} existe`, 1);
    if (S.flags.get(k) === true)
      say(`${k} está ON desde una corrida anterior de demo:a1 (el paso 10 lo vuelve a decidir)`);
  }
  say(
    `planes: ${["basico", "negocio", "empresa", "conecta"].map((c) => `${c} $${plan(c)?.price ?? "—"}`).join(" · ")} · ` +
      `usuario adicional $${user?.price ?? "—"}/mes · visita adicional $${visit?.price ?? "—"} (${visit?.billing ?? "?"})`,
  );
  say(
    `flags A1: ${[...A1_LOCKED_FLAGS, ...A1_PROVEN_FLAGS.map(([k]) => k)].map((k) => `${k}=${S.flags.get(k)}`).join(" ")}`,
  );
});

await runStep(2, "el sitio antes de los flags — GET WEB/ · /soporte-ti · /internet", async () => {
  const [homeHtml, supportHtml, internetHtml] = await Promise.all([
    fetchHtml("/"),
    fetchHtml("/soporte-ti"),
    fetchHtml("/internet"),
  ]);
  const home = pageText(homeHtml);
  const support = pageText(supportHtml);
  const internet = pageText(internetHtml);
  const prices = S.flags?.get("precios_planes") === true;
  check(home.includes("Seguridad y continuidad"), 'la portada dice "Seguridad y continuidad"', 2);
  check(home.includes("Mastercard"), "la portada cita la fuente (Mastercard)", 2);
  if (prices) {
    for (const t of ["$375", "$550", "Usuario adicional: $20/mes", "más ITBMS (7 %)"])
      check(support.includes(t), `/soporte-ti muestra "${t}"`, 2);
  } else say("precios_planes OFF: /soporte-ti no muestra precios (se omiten esas comprobaciones)");
  const extraOn = S.flags?.get("visita_adicional_cotizada") === true;
  if (!extraOn)
    check(
      !support.includes("Visita adicional en sitio:"),
      "/soporte-ti no muestra la visita adicional (flag OFF)",
      2,
    );
  else say("visita_adicional_cotizada ya está ON (corrida anterior): /soporte-ti puede mostrar su precio");
  // A2 (2026-11-21): Conecta = internet gestionado por sede; the link is quoted apart (resold under concession No. 500)
  check(internet.includes("Conecta"), '/internet dice "Conecta"', 2);
  check(internet.includes("internet gestionado"), '/internet dice "internet gestionado"', 2);
  check(/el enlace de internet se cotiza aparte|te cotizamos el enlace/i.test(internet), '/internet dice que el enlace de internet se cotiza aparte', 2);
  for (const t of ["Vendemos el enlace", "no revende", "no vende ni revende"])
    check(!internet.includes(t), `/internet no dice "${t}"`, 2);
  const start = internetHtml.indexOf('data-testid="plan-conecta"');
  if (start >= 0) {
    const end = internetHtml.indexOf("</section>", start);
    const card = pageText(internetHtml.slice(start, end < 0 ? undefined : end));
    check(card.includes("más ITBMS"), 'la tarjeta de Conecta dice "más ITBMS"', 2);
    check(card.includes("se cotiza aparte"), 'la tarjeta de Conecta dice que el enlace se cotiza aparte', 2);
  } else if (prices) check(false, "/internet no muestra la tarjeta plan-conecta", 2);
  say(
    `portada: seguridad y continuidad + fuente · /soporte-ti: ${prices ? "precios del catálogo y nota de ITBMS" : "sin precios"} · ` +
      "/internet: Conecta como internet gestionado, el enlace se cotiza aparte",
  );
});

await runStep(
  3,
  "cotización con su foto de precios — POST /leads/manual · /leads/:id/quotes · /quotes/:id/send (ventas)",
  async () => {
    S.company = `Demo A1 ${stamp}, S.A.`;
    S.email = `demoa1+${stamp}@vijor.test`;
    const lead = await post(`${VENTAS}/api/v1/leads/manual`, {
      name: `Ana Demo ${stamp}`,
      company: S.company,
      phone,
      email: S.email,
      need: "combo",
      users: 15,
    });
    S.leadId = lead.id;
    const quote = await post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, {
      supportPlanCode: "negocio",
      users: 15,
      internetSites: ["Sede principal"],
    });
    S.sent = await post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
    S.quoteId = quote.id;
    const q = await get(`${VENTAS}/api/v1/quotes/${quote.id}`);
    const t = q.priceTerms ?? {};
    check(
      money2(amountOf(q.monthlyTotal)) === "445.66",
      `mensualidad $445.66 (es ${amountOf(q.monthlyTotal)})`,
      3,
    );
    const conectaLine = (q.lines ?? []).find((l) => String(l.description ?? "").startsWith(CONECTA_NAME));
    check(
      conectaLine?.description === `${CONECTA_NAME} — Sede principal`,
      `línea "${CONECTA_NAME} — Sede principal" (es "${conectaLine?.description ?? "—"}")`,
      3,
    );
    check(
      money2(t.extraUserPrice) === "20.00",
      `priceTerms.extraUserPrice 20.00 (es ${t.extraUserPrice})`,
      3,
    );
    check(
      money2(t.extraVisitPrice) === "40.00",
      `priceTerms.extraVisitPrice 40.00 (es ${t.extraVisitPrice})`,
      3,
    );
    check(money2(t.comboPercent) === "10.00", `priceTerms.comboPercent 10 (es ${t.comboPercent})`, 3);
    check(
      money2(t.slaCreditPercent) === "10.00",
      `priceTerms.slaCreditPercent 10 (es ${t.slaCreditPercent})`,
      3,
    );
    say(
      `${q.number}: mensualidad $${amountOf(q.monthlyTotal)} (ITBMS incluido) · foto de precios ${t.pricedAt ? pa(t.pricedAt) : "—"}: ` +
        `usuario adicional $${t.extraUserPrice ?? "—"}, visita adicional $${t.extraVisitPrice ?? "—"}, combo ${t.comboPercent ?? "—"} %, crédito SLA ${t.slaCreditPercent ?? "—"} %`,
    );
  },
);

await runStep(
  4,
  "aceptación, firma con evidencia completa y copia firmada — /public/accept · /otp · /sign (ventas) · contrato_firmado",
  async () => {
    need(S.sent?.token && S.quoteId, "la cotización enviada (paso 3)");
    const accepted = await post(`${VENTAS}/api/v1/quotes/${S.quoteId}/public/accept?token=${S.sent.token}`, {
      company: S.company,
      ruc: `155${stamp}-1-2020`,
      dv: "45",
      legalRepresentative: "Ana Pérez",
      billingEmail: S.email,
      whatsapp: phone,
      securityContactEmail: "seguridad@demo.test",
      sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }],
      consent: true,
      turnstileToken: "demo",
    });
    S.contractId = accepted.contractId;
    const tok = accepted.contractToken;
    const pub = await get(`${VENTAS}/api/v1/contracts/${S.contractId}/public?token=${tok}`);
    check(
      pub.channels?.email === false,
      `el código no se ofrece por correo (channels.email ${pub.channels?.email})`,
      4,
    );
    check(
      pub.declarations?.items?.length === 3,
      `tres declaraciones (hay ${pub.declarations?.items?.length ?? 0})`,
      4,
    );
    check(/^[0-9a-f]{64}$/.test(pub.documentSha256 ?? ""), "huella SHA-256 del documento presentado", 4);
    const byEmail = await call("POST", `${VENTAS}/api/v1/contracts/${S.contractId}/public/otp?token=${tok}`, {
      channel: "email",
    });
    check(byEmail.status === 400, `código por correo rechazado (HTTP ${byEmail.status})`, 4);
    await post(`${VENTAS}/api/v1/contracts/${S.contractId}/public/otp?token=${tok}`, { channel: "whatsapp" });
    const otp = await waitFor(async () =>
      (await msgs("templateCode=firma_otp&limit=50")).find((m) => m.correlation?.contractId === S.contractId),
    );
    const code = need(/\b(\d{6})\b/.exec(otp?.body ?? "")?.[1], "el código de firma (mensaje firma_otp)");
    await post(
      `${VENTAS}/api/v1/contracts/${S.contractId}/public/sign?token=${tok}`,
      { code, ...SIGNER },
      { "user-agent": USER_AGENT },
    );
    const c = await get(`${VENTAS}/api/v1/contracts/${S.contractId}`);
    S.contractNumber = c.number;
    const sig = (c.signatures ?? []).at(-1) ?? {};
    check(c.templateVersion === "2026-11-A2", `plantilla 2026-11-A2 (es ${c.templateVersion})`, 4);
    check(
      sig.signerIdType === "cedula" && sig.signerIdNumber === "8-123-4567",
      "documento del firmante guardado",
      4,
    );
    check(sig.signerRole === "Gerente general", "cargo del firmante guardado", 4);
    check(
      sig.authorityDeclared === true && sig.remoteAccessAuthorized === true,
      "declaraciones de facultades y de acceso remoto",
      4,
    );
    check(
      (sig.declarations ?? []).length === 3,
      `tres declaraciones guardadas (hay ${(sig.declarations ?? []).length})`,
      4,
    );
    check(
      typeof sig.verifiedPhone === "string" && sig.verifiedPhone.endsWith(phone),
      "teléfono verificado con el código",
      4,
    );
    check(sig.otpCode === code, "código validado guardado", 4);
    check(sig.userAgent === USER_AGENT, `navegador del firmante (es ${sig.userAgent ?? "—"})`, 4);
    check(
      /^[0-9a-f]{64}$/.test(sig.signedPdfSha256 ?? "") && sig.signedPdfSha256 !== sig.pdfSha256,
      "dos huellas distintas: presentado y firmado",
      4,
    );
    const delivered = await waitFor(async () => {
      const rows = (await msgs("templateCode=contrato_firmado&limit=100")).filter(
        (m) => m.correlation?.contractId === S.contractId,
      );
      return rows.some((m) => m.channel === "whatsapp") && rows.some((m) => m.channel === "email")
        ? rows
        : undefined;
    });
    check(delivered, "contrato_firmado por WhatsApp y correo", 4);
    for (const m of delivered ?? []) {
      check(
        m.body?.includes("/firma/") && m.body?.includes(sig.signedPdfSha256 ?? "∅"),
        `contrato_firmado (${CHANNEL_LABEL[m.channel] ?? m.channel}) lleva el enlace y la huella`,
        4,
      );
    }
    const link = /\/firma\/([0-9a-f-]{36})\?token=([0-9a-f]+)/.exec(delivered?.[0]?.body ?? "");
    let match = false;
    if (link) {
      const res = await fetch(`${VENTAS}/api/v1/contracts/${link[1]}/public/pdf?token=${link[2]}`, {
        signal: AbortSignal.timeout(30_000),
      });
      const bytes = Buffer.from(await res.arrayBuffer());
      match = res.ok && sha256(bytes) === sig.signedPdfSha256;
      check(
        match,
        `el PDF del enlace tiene la huella del firmado (HTTP ${res.status}, ${bytes.length} bytes)`,
        4,
      );
    } else check(false, "el mensaje contrato_firmado no trae un enlace /firma/<id>?token=", 4);
    say(
      `contrato ${c.number} · plantilla ${c.templateVersion} · firmó ${sig.signerName ?? "—"} (cédula, ${sig.signerRole ?? "—"}) desde "${sig.userAgent ?? "—"}"`,
    );
    say(
      `huella presentado ${String(sig.pdfSha256 ?? "—").slice(0, 16)}… · firmado ${String(sig.signedPdfSha256 ?? "—").slice(0, 16)}… · copia descargada del enlace: ${match ? "misma huella" : "no coincide"}`,
    );
  },
);

/** One extra visit: book it, wait for the automatic quote, its message and mesa's status. */
async function bookExtra(n, label) {
  const r = await post(`${MESA}/api/v1/tickets/${S.ticketId}/visits`, { siteId: S.siteId });
  S.visits.push(r.visit.id);
  check(r.billableExtra === true, `${label}: marcada como visita extra`, n);
  const q = need(
    await waitFor(
      async () => listOf(await get(`${VENTAS}/api/v1/quotes?kind=visita_extra&visitId=${r.visit.id}`))[0],
      45,
    ),
    `la cotización automática de la ${label} (ventas)`,
  );
  check(
    money2(amountOf(q.total)) === "42.80" && money2(amountOf(q.monthlyTotal)) === "0.00",
    `${label}: total $42.80 y mensualidad $0.00 (es ${amountOf(q.total)} / ${amountOf(q.monthlyTotal)})`,
    n,
  );
  const line = (q.lines ?? [])[0]?.description ?? "";
  check(line.startsWith("Visita adicional en sitio — ticket TK-"), `${label}: línea "${line}"`, n);
  const req = (await outbox(MESA, "mesa.visita_extra.requerida.v1")).find(
    (x) => x.payload?.visitId === r.visit.id,
  );
  check(
    /^TK-\d{4}-\d{4,}$/.test(req?.payload?.ticketNumber ?? ""),
    `${label}: mesa.visita_extra.requerida lleva ticketNumber`,
    n,
  );
  const sent = await waitFor(async () => {
    const rows = (await msgs("templateCode=cotizacion_visita_extra&limit=100")).filter(
      (m) => m.correlation?.visitId === r.visit.id,
    );
    return rows.length >= 2 ? rows : undefined;
  });
  check(sent, `${label}: cotizacion_visita_extra por WhatsApp y correo`, n);
  const enviada = await waitFor(async () => {
    const v = await get(`${MESA}/api/v1/visits/${r.visit.id}`);
    return v.extraQuote?.status === "enviada" ? v : undefined;
  });
  check(enviada, `${label}: mesa ve la cotización enviada`, n);
  return { visit: r.visit, quote: q };
}
const quoteStatus = (id) => waitFor(async () => (await get(`${VENTAS}/api/v1/quotes/${id}`)).status);
const answerUrl = (q, action) => `${WEB}/api/cotizaciones/${q.id}?token=${q.token}&accion=${action}`;

await runStep(
  5,
  "visitas extra: aceptada, rechazada, sin respuesta y cancelada — POST /tickets/:id/visits ×5 (mesa) · cotización automática (ventas)",
  async () => {
    need(S.contractId, "el contrato firmado (paso 4)");
    const acc = need(
      await waitFor(
        async () => (await get(`${CLIENTES}/api/v1/accounts`)).find((a) => a.company === S.company),
        45,
      ),
      "la cuenta en clientes (alta automática)",
    );
    S.accountId = acc.id;
    const full = await get(`${CLIENTES}/api/v1/accounts/${acc.id}`);
    S.siteId = need(full.sites?.[0]?.id, "la sede de la cuenta");
    const quota = await waitFor(async () => {
      const q = await get(`${MESA}/api/v1/accounts/${acc.id}/visit-quota`);
      return q.included === 1 ? q : undefined;
    }, 45);
    check(quota, "mesa: el plan Negocio incluye 1 visita al mes", 5);
    const t = await post(`${MESA}/api/v1/tickets`, {
      accountId: acc.id,
      siteId: S.siteId,
      subject: "TEST A1 visita",
      description: "Revisión en sitio de la demo A1",
    });
    S.ticketId = t.id;
    S.tickets.push(t.id);
    const first = await post(`${MESA}/api/v1/tickets/${t.id}/visits`, { siteId: S.siteId });
    S.visits.push(first.visit.id);
    check(first.billableExtra === false, "visita 1 incluida en el plan", 5);
    // visit 2: accepted (twice: the second answer is idempotent)
    const v2 = await bookExtra(5, "visita 2");
    const page = pageText(await fetchHtml(`/cotizacion/${v2.quote.id}?token=${v2.quote.token}`));
    check(
      page.includes("Aceptar la visita adicional") && page.includes("No la necesito"),
      "la página de la cotización ofrece aceptar o «No la necesito»",
      5,
    );
    const a1 = await call("POST", answerUrl(v2.quote, "aceptar_visita"), {
      consent: true,
      turnstileToken: "demo",
    });
    const a2 = await call("POST", answerUrl(v2.quote, "aceptar_visita"), {
      consent: true,
      turnstileToken: "demo",
    });
    check(
      a1.status === 200 && a1.body?.status === "aceptada" && a1.body?.alreadyAnswered === false,
      `primera aceptación 200 aceptada (HTTP ${a1.status} ${detail(a1.body)})`,
      5,
    );
    check(
      a2.status === 200 && a2.body?.alreadyAnswered === true,
      `segunda aceptación alreadyAnswered (HTTP ${a2.status})`,
      5,
    );
    const accepted = await waitFor(
      async () => (await get(`${MESA}/api/v1/visits/${v2.visit.id}`)).extraQuote?.status === "aceptada",
    );
    check(accepted, "mesa: visita 2 aceptada", 5);
    // visit 3: rejected
    const v3 = await bookExtra(5, "visita 3");
    const rj = await call("POST", answerUrl(v3.quote, "rechazar_visita"), { turnstileToken: "demo" });
    check(
      rj.status === 200 && rj.body?.status === "rechazada",
      `«No la necesito» → rechazada (HTTP ${rj.status} ${detail(rj.body)})`,
      5,
    );
    const cancelled3 = await waitFor(
      async () => (await get(`${MESA}/api/v1/visits/${v3.visit.id}`)).status === "cancelada",
    );
    check(cancelled3, "mesa: visita 3 cancelada", 5);
    const deferred = await waitFor(
      async () => (await get(`${MESA}/api/v1/tickets/${t.id}`)).sla?.onsiteDeferredByCustomer === true,
    );
    check(deferred, "el ticket cuenta la atención en sitio como diferida por el cliente", 5);
    check((await quoteStatus(v3.quote.id)) === "rechazada", "ventas: cotización 3 rechazada", 5);
    // visit 4: not answered before the deadline (simulated expiry)
    const v4 = await bookExtra(5, "visita 4");
    await post(`${MESA}/api/v1/dev/visits/${v4.visit.id}/extra-quote/expire`, {});
    const cancelled4 = await waitFor(
      async () => (await get(`${MESA}/api/v1/visits/${v4.visit.id}`)).status === "cancelada",
    );
    check(cancelled4, "mesa: visita 4 cancelada al vencer el plazo", 5);
    const void4 = (await outbox(MESA, "mesa.visita_extra.anulada.v1")).filter(
      (x) => x.payload?.visitId === v4.visit.id,
    );
    check(
      void4.length === 1 && void4[0]?.payload?.reason === "sin_aceptar",
      `un mesa.visita_extra.anulada sin_aceptar (hay ${void4.length})`,
      5,
    );
    const voided4 = await waitFor(async () =>
      (await get(`${VENTAS}/api/v1/quotes/${v4.quote.id}`)).status === "anulada" ? true : undefined,
    );
    check(voided4, "ventas: cotización 4 anulada", 5);
    const told = await waitFor(async () => {
      const rows = (await msgs("templateCode=visita_extra_no_aceptada&limit=100")).filter(
        (m) => m.correlation?.visitId === v4.visit.id,
      );
      return rows.some((m) => m.channel === "whatsapp") && rows.some((m) => m.channel === "email")
        ? rows
        : undefined;
    });
    check(told, "visita_extra_no_aceptada por WhatsApp y correo", 5);
    // visit 5: cancelled by staff
    const v5 = await bookExtra(5, "visita 5");
    await post(`${MESA}/api/v1/visits/${v5.visit.id}/cancel`, {
      reason: "Demo A1: el cliente ya no la necesita",
    });
    const voided5 = await waitFor(async () =>
      (await get(`${VENTAS}/api/v1/quotes/${v5.quote.id}`)).status === "anulada" ? true : undefined,
    );
    check(voided5, "ventas: cotización 5 anulada al cancelar la visita", 5);
    const void5 = (await outbox(MESA, "mesa.visita_extra.anulada.v1")).filter(
      (x) => x.payload?.visitId === v5.visit.id,
    );
    check(
      void5.length === 1 && void5[0]?.payload?.reason === "cancelada",
      `un mesa.visita_extra.anulada cancelada (hay ${void5.length})`,
      5,
    );
    const void3 = (await outbox(MESA, "mesa.visita_extra.anulada.v1")).filter(
      (x) => x.payload?.visitId === v3.visit.id,
    );
    check(
      void3.length === 1 && void3[0]?.payload?.reason === "rechazada",
      `un mesa.visita_extra.anulada rechazada (hay ${void3.length})`,
      5,
    );
    say(
      `${v2.quote.number}: aceptada · ${v3.quote.number}: rechazada (visita cancelada, sitio diferido) · ` +
        `${v4.quote.number}: sin respuesta → anulada y aviso al cliente · ${v5.quote.number}: visita cancelada → anulada`,
    );
    say(
      `cada visita extra $42.80 (ITBMS incluido), aceptación hasta ${pa(v2.quote.validUntil)} para la visita del ${pa(v2.visit.scheduledAt)}`,
    );
    // the manual ticket is not left open: a later WhatsApp from the same number must open its own ticket (step [6])
    const res = await call("POST", `${MESA}/api/v1/tickets/${t.id}/resolve`, {
      resolutionCode: "no_procede",
      note: "Demo A1: visitas verificadas",
    });
    if (!res.ok) say(`(el ticket de visitas queda abierto: HTTP ${res.status} ${detail(res.body)})`);
  },
);

await runStep(
  6,
  "incidente de seguridad: pista interna, confirmación, avisos de 72 horas y cierre — WhatsApp → mesa /security",
  async () => {
    const acc = need(S.accountId, "la cuenta (paso 5)");
    const text = "Nos hackearon el correo y están enviando correos falsos";
    await post(`${NOTIF}/api/v1/dev/whatsapp/inbound`, { from: `507${phone}`, text, name: "Ana Pérez" });
    const listed = need(
      await waitFor(async () => (await get(`${MESA}/api/v1/tickets?accountId=${acc}&channel=whatsapp`))[0]),
      "el ticket de WhatsApp en mesa",
    );
    const id = listed.id;
    S.tickets.push(id);
    const before = await get(`${MESA}/api/v1/tickets/${id}`);
    check(
      before.classification?.suspectedSecurity === "nos hackearon",
      `pista interna "nos hackearon" (es ${before.classification?.suspectedSecurity ?? "—"})`,
      6,
    );
    check(before.kind !== "incidente_seguridad", `la pista no cambia el tipo (es ${before.kind})`, 6);
    const hint = await waitFor(
      async () => (await msgs(`ticketId=${id}&templateCode=incidente_seguridad_posible`)).length > 0,
    );
    check(hint, "alerta interna incidente_seguridad_posible", 6);
    // a staff reply: the first response the KPI of step [9] counts
    await post(`${MESA}/api/v1/tickets/${id}/events`, {
      kind: "mensaje",
      body: "Hola, Ana: ya estamos revisando tu correo. Te escribimos en unos minutos.",
    });
    const confirmed = await post(`${MESA}/api/v1/tickets/${id}/security`, {
      detectedBy: "pista",
      summary: "Acceso no autorizado a una cuenta de correo; se enviaron mensajes falsos a clientes.",
      measures:
        "Cambiamos la contraseña, cerramos las sesiones abiertas y activamos la verificación en dos pasos.",
    });
    check(
      confirmed.kind === "incidente_seguridad" && confirmed.priority === "critica",
      `confirmado: incidente de seguridad, prioridad crítica (es ${confirmed.kind} · ${confirmed.priority})`,
      6,
    );
    const knownAt = need(confirmed.security?.knownAt, "el registro del incidente (knownAt)");
    const notice = await waitFor(async () => {
      const rows = await msgs(`ticketId=${id}&templateCode=incidente_seguridad_aviso`);
      const to = new Set(rows.map((m) => m.toAddr));
      return rows.some((m) => m.channel === "whatsapp") && to.has(S.email) && to.has("seguridad@demo.test")
        ? rows
        : undefined;
    });
    check(notice, "aviso al cliente por WhatsApp, al correo de facturación y al contacto de seguridad", 6);
    const internalOk = notifStatus.internalWhatsapp && notifStatus.internalEmail;
    const internal = await waitFor(
      async () => {
        const rows = (await msgs(`ticketId=${id}&templateCode=incidente_seguridad_interno`)).filter((m) =>
          m.dedupeKey?.includes(":confirmado:"),
        );
        return rows.length >= 2 ? rows : undefined;
      },
      internalOk ? 30 : 3,
    );
    check(internal, "alerta interna incidente_seguridad_interno (confirmado) por WhatsApp y correo", 6);
    const at = (h) => new Date(Date.parse(knownAt) + h * H + 60_000).toISOString();
    const evaluate = (iso) => post(`${MESA}/api/v1/dev/tickets/${id}/security/evaluate`, { at: iso });
    const plan = [
      [24, "recordatorio_24h"],
      [24, null],
      [48, "recordatorio_48h"],
      [66, "alerta_66h"],
      [72, "vencido"],
    ];
    for (const [h, stage] of plan) {
      const r = await evaluate(at(h));
      const emitted = r.emitted ?? [];
      check(
        stage ? emitted.length === 1 && emitted[0] === stage : emitted.length === 0,
        `evaluación a ${h} h 1 min → ${stage ?? "nada nuevo"} (emitió ${emitted.join(", ") || "nada"})`,
        6,
      );
    }
    const rows = (await outbox(MESA, "mesa.incidente_seguridad.aviso.v1")).filter(
      (x) => x.payload?.ticketId === id,
    );
    for (const stage of ["confirmado", "recordatorio_24h", "recordatorio_48h", "alerta_66h", "vencido"]) {
      const n = rows.filter((x) => x.payload?.stage === stage).length;
      check(n === 1, `un aviso ${stage} en el outbox de mesa (hay ${n})`, 6);
    }
    const followUps = await waitFor(
      async () => {
        const rem = await msgs(`ticketId=${id}&templateCode=incidente_seguridad_recordatorio`);
        const int = await msgs(`ticketId=${id}&templateCode=incidente_seguridad_interno`);
        const has = (list, stage) => list.some((m) => m.dedupeKey?.includes(`:${stage}:`));
        return has(rem, "recordatorio_24h") &&
          has(rem, "recordatorio_48h") &&
          has(int, "alerta_66h") &&
          has(int, "vencido")
          ? { rem, int }
          : undefined;
      },
      internalOk ? 30 : 5,
    );
    check(followUps, "recordatorios de 24 h y 48 h al cliente; alertas internas de 66 h y 72 h", 6);
    const all = [...(followUps?.rem ?? []), ...(followUps?.int ?? []), ...(notice ?? [])];
    check(
      all.every((m) => m.correlation?.ticketId === id),
      "todos los avisos llevan correlation.ticketId",
      6,
    );
    const dupes = all.length - new Set(all.map((m) => m.dedupeKey)).size;
    check(dupes === 0, `cada aviso una sola vez (${dupes} repetidos)`, 6);
    await post(`${MESA}/api/v1/tickets/${id}/resolve`, {
      resolutionCode: "resuelto_remoto",
      note: "Demo A1: cuenta recuperada",
      customerSummary: "Recuperamos tu cuenta de correo y cerramos los accesos no autorizados.",
    });
    const early = await call("POST", `${MESA}/api/v1/tickets/${id}/close`, {});
    check(
      early.status === 409 && early.body?.errors?.[0]?.code === "security_open",
      `cerrar con el incidente abierto → 409 security_open (HTTP ${early.status} ${detail(early.body)})`,
      6,
    );
    await post(`${MESA}/api/v1/tickets/${id}/security/close`, {
      reason: "no_aplica",
      note: "Demo A1: no hubo datos personales afectados.",
    });
    const closed = await call("POST", `${MESA}/api/v1/tickets/${id}/close`, {});
    check(
      closed.status === 200,
      `cerrar después del seguimiento → 200 (HTTP ${closed.status} ${detail(closed.body)})`,
      6,
    );
    say(
      `${before.number}: ${before.kind} · ${before.priority} con pista «${before.classification?.suspectedSecurity ?? "—"}» → confirmado ${pa(knownAt)}, ` +
        `plazo ${pa(confirmed.security?.deadlineAt)} · avisos: confirmado, 24 h, 48 h, 66 h, 72 h (una vez cada uno) · cerrado ${closed.status === 200 ? "sí" : "no"}`,
    );
  },
);

await runStep(
  7,
  "caída de 7 horas reportada por Vijor NetOps: ticket de enlace, número de reclamo y crédito pedido al operador como nota; el ERP no escribe al operador ni factura nada — /dev/netops/tickets · /claims · /resolve (integraciones)",
  async () => {
    const acc = need(S.accountId, "la cuenta (paso 5)");
    const siteId = need(S.siteId, "la sede de la cuenta (paso 5)");
    const startedAt = new Date(Date.now() - 7 * H).toISOString();
    const req = await netops("tickets", {
      accountId: acc,
      siteId,
      kind: "link_down",
      severity: "critical",
      title: "Enlace sin respuesta",
      startedAt,
    });
    const ticketId = need(req.body?.ticketId, "el ticket de internet caído (integraciones)");
    const ext = req.body.externalId;
    S.tickets.push(ticketId);
    const t = await waitFor(() => get(`${MESA}/api/v1/tickets/${ticketId}`));
    check(
      t?.channel === "monitor" && t?.kind === "enlace" && t?.priority === "critica",
      `ticket monitor · enlace · crítica (es ${t?.channel} · ${t?.kind} · ${t?.priority})`,
      7,
    );
    const claim = `R-${stamp}`;
    const cl = await netops("claims", { accountId: acc, siteId, claimNumber: claim, creditRequested: true, ticketExternalId: ext });
    check(cl.status === 200 && cl.body?.status === "procesado", `reclamo procesado (${cl.body?.status ?? detail(cl.body)})`, 7);
    const note = await waitFor(async () =>
      (await get(`${MESA}/api/v1/tickets/${ticketId}`)).events?.find(
        (e) => e.kind === "sistema" && e.body?.includes(`número ${claim}`),
      ),
    );
    check(note, "nota con el número de reclamo en el ticket", 7);
    check(
      note?.body?.includes("Se pidió al operador el crédito por el tiempo sin servicio."),
      "la nota dice que se pidió el crédito al operador",
      7,
    );
    const res = await netops(`tickets/${encodeURIComponent(ext)}/resolve`, { durationMin: 425, cause: "Corte de fibra del operador" });
    check(res.status === 200, `resolución aceptada (HTTP ${res.status})`, 7);
    const solved = await waitFor(async () => {
      const d = await get(`${MESA}/api/v1/tickets/${ticketId}`);
      return d.status === "resuelto" ? d : undefined;
    });
    check(solved?.resolutionCode === "recuperado", "ticket del enlace resuelto en mesa (recuperado)", 7);
    await sleep(2000);
    const sent = (await msgs(`ticketId=${ticketId}`)).filter(
      (m) => m.templateCode?.startsWith("reclamo_operador") || m.templateCode?.startsWith("enlace_") || m.toAddr?.includes(phone),
    );
    check(
      sent.length === 0,
      `el ERP no escribió al operador ni al cliente (NetOps lo hace con su propio WhatsApp; hay ${sent.length})`,
      7,
    );
    // m12: a carrier claim produces only integraciones.ticket.actualizado — never a credit note or an invoice line
    const rows = await get(`${INTEGRACIONES}/api/v1/dev/outbox?limit=200`);
    const mine = rows.filter((r) => Date.parse(r.occurredAt) >= Date.parse(startedAt) && (r.payload?.ticketId === ticketId || r.payload?.accountId === acc));
    const subjects = [...new Set(mine.map((r) => r.subject))];
    check(
      mine.some((r) => r.subject === "integraciones.ticket.actualizado.v1" && r.payload?.action === "reclamo_operador" && r.payload?.claim?.creditRequested === true),
      "integraciones.ticket.actualizado {reclamo_operador, crédito pedido}",
      7,
    );
    check(
      subjects.every((s) => s.startsWith("integraciones.ticket.")),
      `ningún evento para facturación por el reclamo (eventos: ${subjects.join(", ") || "—"})`,
      7,
    );
    say(
      `caída desde ${pa(startedAt)} → ${t?.number ?? "TK-?"} enlace · crítica · reclamo ${claim} con crédito pedido (nota) · ` +
        `resuelto tras 425 min · avisos al cliente y al operador: de Vijor NetOps · nada para facturación (el crédito es del operador al cliente)`,
    );
  },
);

await runStep(
  8,
  "aviso de renovación 60 días antes, una vez por contrato — POST /dev/jobs/lifecycle (clientes)",
  async () => {
    const acc = need(S.accountId, "la cuenta (paso 5)");
    const full = await get(`${CLIENTES}/api/v1/accounts/${acc}`);
    const number = need(full.contracts?.find((c) => c.number)?.number, "el número del contrato en clientes");
    const rows = full.contracts.filter((c) => c.number === number);
    check(rows.length === 2, `soporte e internet comparten el número ${number} (hay ${rows.length})`, 8);
    for (const c of rows) {
      await post(`${CLIENTES}/api/v1/dev/jobs/lifecycle`, {
        at: new Date(Date.parse(c.endAt) - 59 * DAY).toISOString(),
        contractId: c.id,
      });
    }
    const notices = await waitFor(async () => {
      const list = await msgs(`accountId=${acc}&templateCode=contrato_por_vencer`);
      return list.length >= 2 ? list : undefined;
    });
    await sleep(3000); // a duplicate, if any, would be queued by now
    const list = await msgs(`accountId=${acc}&templateCode=contrato_por_vencer`);
    const byChannel = (ch) => list.filter((m) => m.channel === ch).length;
    check(
      notices && byChannel("whatsapp") === 1 && byChannel("email") === 1,
      `contrato_por_vencer una vez por canal (WhatsApp ${byChannel("whatsapp")}, correo ${byChannel("email")})`,
      8,
    );
    check(
      list.every((m) => m.body?.includes(number)),
      "el aviso nombra el contrato",
      8,
    );
    say(`${number} vence ${pa(rows[0]?.endAt)} · aviso: "${firstLine(list[0]?.body)}"`);
  },
);

await runStep(
  9,
  "datos de KPI y registro de incumplimientos — GET /stats/kpis · /sla-breaches (mesa)",
  async () => {
    const acc = need(S.accountId, "la cuenta (paso 5)");
    const period = periodOf(new Date());
    const k = await get(`${MESA}/api/v1/stats/kpis?period=${period}&includeTest=true`);
    const num = (v) => v === null || typeof v === "number";
    check(num(k.ticketsPerUser?.value), "tickets por usuario: número o null", 9);
    check(
      num(k.firstResponse?.avgBusinessMin) && (k.firstResponse?.count ?? 0) >= 1,
      `primera respuesta con al menos un ticket (hay ${k.firstResponse?.count ?? 0})`,
      9,
    );
    check(num(k.slaMet?.pct), "% de SLA cumplido: número o null", 9);
    check(num(k.endpointsPerTechnician?.value), "endpoints por técnico: número o null", 9);
    check(num(k.hoursPerVisit?.avgHours), "horas por visita: número o null", 9);
    const breaches = await get(`${MESA}/api/v1/sla-breaches?accountId=${acc}&includeSimulated=true`);
    check(Array.isArray(breaches), "registro de incumplimientos legible", 9);
    say(
      `${period} (${k.source}): tickets/usuario ${k.ticketsPerUser?.value ?? "—"} (${k.ticketsPerUser?.tickets ?? 0}/${k.ticketsPerUser?.users ?? 0}) · ` +
        `primera respuesta media ${k.firstResponse?.avgBusinessMin ?? "—"} min hábiles (n=${k.firstResponse?.count ?? 0}) · SLA cumplido ${k.slaMet?.pct ?? "—"} % · ` +
        `endpoints/técnico ${k.endpointsPerTechnician?.value ?? "—"} · horas/visita ${k.hoursPerVisit?.avgHours ?? "—"}`,
    );
    say(
      breaches.length === 0
        ? "incumplimientos de la cuenta (90 días): ninguno"
        : `incumplimientos de la cuenta (90 días): ${breaches.map((b) => `${b.number} ${b.kind} vencía ${pa(b.dueAt)}${b.simulated ? " (simulado)" : ""}`).join(" · ")}`,
    );
  },
);

await runStep(
  10,
  "promesas A1: solo se encienden las que esta corrida probó — PUT /flags/:key (catalogo) · sitio",
  async () => {
    const before = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
    for (const [key, proof] of A1_PROVEN_FLAGS) {
      if (passed(proof)) {
        await put(`${CATALOGO}/api/v1/flags/${key}`, { implemented: true });
        say(`${key}: ON ([${proof}] pasó)`);
      } else if (before.get(key) === true) {
        await put(`${CATALOGO}/api/v1/flags/${key}`, { implemented: false });
        say(`${key}: se apaga ([${proof}] falló)`);
      } else say(`${key}: se mantiene OFF ([${proof}] falló)`);
    }
    const state = new Map((await get(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));
    for (const k of [...A1_LOCKED_FLAGS, ...NETOPS_FLAGS]) check(state.get(k) !== true, `${k} sigue OFF`, 10);
    const expected = [];
    if (state.get("visita_adicional_cotizada") && state.get("precios_planes"))
      expected.push(["/soporte-ti", "Visita adicional en sitio: $40"]);
    if (state.get("aviso_incidentes_seguridad")) expected.push(["/", "Un plan de respuesta"]);
    const deadline = Date.now() + (2 * REVALIDATE_SECONDS + 30) * 1000;
    let missing = expected;
    for (;;) {
      const pages = new Map();
      for (const p of new Set(missing.map(([x]) => x))) pages.set(p, pageText(await fetchHtml(p)));
      missing = missing.filter(([p, text]) => !(pages.get(p) ?? "").includes(text));
      if (missing.length === 0 || Date.now() + 10_000 > deadline) break;
      await sleep(10_000);
    }
    for (const [p, text] of missing)
      check(false, `${p} no muestra "${text}" (esperé ${2 * REVALIDATE_SECONDS + 30} s)`, 10);
    say(
      `siguen apagados: ${[...A1_LOCKED_FLAGS, ...NETOPS_FLAGS].map((k) => `${k}=${state.get(k)}`).join(" ")}`,
    );
    const shown = expected.filter((e) => !missing.includes(e));
    say(
      shown.length > 0
        ? `el sitio muestra: ${shown.map(([p, t]) => `${p} "${t}"`).join(" · ")}`
        : "el sitio no tiene promesas nuevas que mostrar",
    );
  },
);

step("fin", "limpieza de la demo y dead letters — visitas, tickets, contratos · VIJOR_DLQ");
ran.add("fin");
const conflictCode = (r) => (r.status === 409 ? r.body?.errors?.[0]?.code : undefined);
for (const v of S.visits) {
  await attempt("fin", `cancelar la visita ${v}`, async () => {
    const r = await call("POST", `${MESA}/api/v1/visits/${v}/cancel`, { reason: "fin de la demo" });
    check(
      r.ok || conflictCode(r) === "visit_closed",
      `cancelar la visita ${v}: HTTP ${r.status} ${detail(r.body)}`,
      "fin",
    );
  });
}
if (S.accountId) {
  const open =
    (await attempt("fin", "listar los tickets abiertos", () =>
      get(`${MESA}/api/v1/tickets?accountId=${S.accountId}&open=true&limit=50`),
    )) ?? [];
  for (const t of open) {
    await attempt("fin", `resolver ${t.number}`, async () => {
      const r = await call("POST", `${MESA}/api/v1/tickets/${t.id}/resolve`, {
        resolutionCode: "no_procede",
        note: "fin de la demo",
      });
      check(
        r.ok || ["already_done", "ticket_closed"].includes(conflictCode(r)),
        `resolver ${t.number}: HTTP ${r.status} ${detail(r.body)}`,
        "fin",
      );
    });
  }
  // as demo:phase3 step [13]: the demo account's contracts end inside the 30-day guarantee, so no automatic job
  // (preventive visits, link probes, lifecycle notices) touches the account after the run
  const contracts =
    (await attempt(
      "fin",
      "leer los contratos de la cuenta",
      async () => (await get(`${CLIENTES}/api/v1/accounts/${S.accountId}`)).contracts,
    )) ?? [];
  for (const c of contracts.filter((x) => x.status !== "cancelado")) {
    await attempt("fin", `cancelar el contrato ${c.number ?? c.id} (${c.kind})`, async () => {
      const r = await call("POST", `${CLIENTES}/api/v1/contracts/${c.id}/cancel`, {
        reason: "fin de la demo",
      });
      check(
        r.ok || r.status === 409,
        `cancelar el contrato ${c.number ?? c.id}: HTTP ${r.status} ${detail(r.body)}`,
        "fin",
      );
    });
  }
}
let grown = [];
try {
  await sleep(3000);
  const dlqAfter = await dlqCounts(jsm);
  grown = DLQ_SUBJECTS.filter((s) => dlqAfter[s] > dlqBefore[s]);
  for (const s of grown)
    console.log(
      `   \x1b[31m✗ ${s}: ${dlqBefore[s]} → ${dlqAfter[s]} mensajes (revisa /tmp/${s.slice(4)}.log)\x1b[0m`,
    );
  if (grown.length === 0) say(`DLQ sin mensajes nuevos (${fmtCounts(dlqAfter)})`);
} catch (err) {
  grown = ["(sin lectura)"];
  console.log(
    `   \x1b[31m✗ no se pudo leer VIJOR_DLQ: ${err instanceof Error ? err.message : String(err)}\x1b[0m`,
  );
}
await nc.close().catch(() => undefined);
const verified = Array.from({ length: 10 }, (_, i) => i + 1).filter(passed).length;
if (failures.size > 0) {
  console.log("\nPasos con fallas:");
  for (const [n, labels] of [...failures.entries()])
    for (const label of labels) console.log(`   [${n}] ${label}`);
}
console.log(
  `\nEnmienda A1: ${verified}/10 pasos verificados${grown.length > 0 ? " · la DLQ creció" : ""}.\n`,
);
process.exit(verified === 10 && grown.length === 0 && !failures.has("fin") ? 0 : 1);
