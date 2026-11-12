#!/usr/bin/env node
// Phase 7 — Producción: local readiness check (CONTRACT §20, ADR-0015). NOT a deploy: it never builds an image, never
// starts staging/prod, never starts the obs or edge profiles of the dev stack and never touches the host Caddy, DNS or
// Azure. It checks that everything the owner needs to go live is present and proven on this host: documents, env
// templates, compose files (both topologies), the 17 images, the edge config, an isolated loopback rehearsal
// (optional, memory), a backup + restore drill into /tmp with a throwaway key (local target; Azurite optional), the
// observability config (one-shot promtool/amtool), a test alert through notificaciones, portal MFA through Keycloak
// step-up, security checks, and that no flag and no dead letter changed.
// Run as vilmai under the build lock, with tecnico and portal stopped (the gate does both):
//   nohup setsid flock -o -w 3600 /tmp/vijor-build.lock corepack pnpm demo:phase7 > /tmp/run-demo7.log 2>&1 &
// Images come from `pnpm images:build` beforehand (missing → exit 2 with the command).
// Exit: 0 = every non-optional step passed (optional steps may be SKIPPED with a reason) · 1 = a check failed ·
// 2 = a precondition is missing (images not built, dev stack not healthy, MemAvailable < 600 MB at start).
// Secrets: values are read from the root .env / service .env files into child environments only; never printed.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { connect } from "nats";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OPS_CLI = join(ROOT, "tools/ops/dist/cli.js");
const CATALOGO = process.env.CATALOGO_URL ?? "http://localhost:3010";
const CLIENTES = process.env.CLIENTES_URL ?? "http://localhost:3012";
const NOTIF = process.env.NOTIFICACIONES_URL ?? "http://localhost:3015";
const KC = process.env.KEYCLOAK_LOCAL_URL ?? "http://localhost:8080";
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
/** Phase 7 readiness, kept as the regression of later phases (Phase 8 runs it on its own branch). */
const BRANCHES = ["phase/7-produccion", "phase/8-erp-puro"];
const TAG = "p7";
const DRILL = "/tmp/vijor-p7-drill";
const OBS_TMP = "/tmp/vijor-p7-obs";
const TOTAL_STEPS = 16;
const OPTIONAL = new Set([6, 9]);
const stamp = Date.now().toString(36);

const SERVICES = [
  ["catalogo", 3010], ["ventas", 3011], ["clientes", 3012], ["mesa", 3013], ["integraciones", 3014],
  ["notificaciones", 3015], ["facturacion", 3016], ["contabilidad", 3017], ["mercadeo", 3018], ["reportes", 3019],
];
const DLQ_SUBJECTS = SERVICES.map(([s]) => `dlq.${s}`);
const IMAGES = [
  ...SERVICES.map(([s]) => `vijor/${s}:${TAG}`),
  `vijor/erp:${TAG}`, `vijor/portal:${TAG}`, `vijor/tecnico:${TAG}`, `vijor/ops:${TAG}`, `vijor/edge:${TAG}`,
  `vijor/keycloak:${TAG}`, `vijor/web:${TAG}-rehearsal`,
];
/** §6.1 pins (the digest is what pins). */
const NODE_PIN = "node:22.23.4-alpine3.24@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202";
/** Azurite as proven by the ops lane (tag for humans, digest pins); reached by name on the dev network. */
const AZURITE_IMAGE = "mcr.microsoft.com/azure-storage/azurite:3.34.0@sha256:0a47e12e3693483cef5c71f35468b91d751611f172d2f97414e9c69113b106d9";
const KEYCLOAK_DIGEST ="sha256:4883630ef9db14031cde3e60700c9a9a8eaf1b5c24db1589d6a2d43de38ba2a9";
const DATABASES = [...SERVICES.map(([s]) => `vijor_${s}`), "keycloak"];
const BUCKETS = ["contratos", "facturas", "reportes", "fotos", "firmas", "respaldos"];
const ALERTS = [
  "VijorServicioCaido", "VijorServicioSinDependencias", "VijorChequeoDeDisponibilidad", "VijorEventosMuertos",
  "VijorOutboxAtrasado", "VijorOutboxTrabado", "VijorConsumidorAtrasado", "VijorBarridoFacturacionDetenido",
  "VijorBarridoReportesDetenido", "VijorReportesFallidos", "VijorBarridoSLADetenido", "VijorIncumplimientoSLA",
  "VijorDiscoCasiLleno", "VijorMemoriaBaja", "VijorReiniciosFrecuentes", "VijorRespaldoAtrasado",
  "VijorSimulacroAtrasado", "VijorCertificadoPorVencer", "VijorMensajesFallidos", "VijorWebhooksSinProcesar",
  "VijorEventLoopLento", "VijorSinMetricas", "VijorFacturasSinAutorizar", "VijorCobrosFallidos", "VijorMensajesEnCola",
];
const RUNBOOKS = ["deploy", "rollback", "backup-restore", "incident", "credential-rotation", "adapters", "cutover",
  "security-hardening", "observability", "secrets-inventory", "go-live-checklist"];
const RUNBOOK_HEADINGS = ["When to use", "Who", "Prerequisites", "Steps", "Verification", "Rollback/abort"];
const LAST_REVIEWED = "Last reviewed: 2026-11-08 (Phase 7, not yet executed)";
const KIT_METRICS = ["vijor_service_info", "vijor_db_up", "vijor_nats_up", "vijor_outbox_pending",
  "vijor_outbox_oldest_pending_age_seconds", "vijor_outbox_stuck", "vijor_webhook_inbox_unprocessed",
  "vijor_process_resident_memory_bytes", "vijor_nodejs_heap_used_bytes", "vijor_nodejs_eventloop_lag_p99_seconds",
  "vijor_process_start_time_seconds"];
const SERVICE_METRICS = {
  mesa: ["vijor_mesa_last_sweep_timestamp_seconds", "vijor_mesa_sweep_interval_seconds", "vijor_mesa_sla_breaches", "vijor_mesa_tickets_open", "vijor_mesa_security_incidents_open"],
  facturacion: ["vijor_billing_last_sweep_timestamp_seconds", "vijor_billing_sweep_interval_seconds", "vijor_billing_enabled", "vijor_billing_invoices_awaiting_pac", "vijor_billing_charges_failed_24h"],
  reportes: ["vijor_reports_last_sweep_timestamp_seconds", "vijor_reports_sweep_interval_seconds", "vijor_reports_enabled", "vijor_reports_failed", "vijor_reports_pending", "vijor_reports_event_lag"],
  notificaciones: ["vijor_messages_failed_24h", "vijor_messages_queued_oldest_age_seconds"],
  // Phase 8 (CONTRACT §11): the gauges of the integration loops (the counters appear after their first increment)
  integraciones: ["vijor_integraciones_deliveries_pending", "vijor_integraciones_customers_unsynced"],
};
const OPS_METRICS = ["vijor_backup_last_success_timestamp_seconds", "vijor_backup_last_failure_timestamp_seconds",
  "vijor_backup_last_set_bytes", "vijor_backup_last_duration_seconds", "vijor_backup_drill_last_success_timestamp_seconds",
  "vijor_backup_sets_complete", "vijor_backup_target_info"];

// ── output and bookkeeping ─────────────────────────────────────────────────────────────────────────────────────
const step = (n, msg) => console.log(`\n\x1b[1;34m[${n}]\x1b[0m ${msg}`);
const say = (msg) => console.log(`   ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ran = new Set();
const failures = new Map();
const skipped = new Map();
function check(cond, label, n) {
  if (cond) console.log(`   \x1b[32m✔\x1b[0m ${label}`);
  else {
    failures.set(n, [...(failures.get(n) ?? []), label]);
    console.log(`   \x1b[31m✘ ${label}\x1b[0m`);
  }
  return Boolean(cond);
}
function skip(n, reason) {
  skipped.set(n, reason);
  console.log(`   \x1b[33mSKIPPED: ${reason}\x1b[0m`);
}
class Precondition extends Error {}
class Skip extends Error {}
/** Diagnostics only (never the gate): `DEMO7_STEPS=1,2,5` runs step 0 and those steps; missing images only warn. */
const ONLY = process.env.DEMO7_STEPS ? new Set(process.env.DEMO7_STEPS.split(",").map(Number)) : null;
async function runStep(n, title, fn) {
  if (ONLY && n !== 0 && !ONLY.has(n)) return;
  step(n, title);
  ran.add(n);
  try {
    await fn();
  } catch (err) {
    if (err instanceof Precondition) throw err;
    if (err instanceof Skip) skip(n, err.message);
    else check(false, `error: ${err instanceof Error ? err.message : String(err)}`, n);
  }
}
const memAvail = () => {
  const m = /MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"));
  return m ? Math.floor(Number(m[1]) / 1024) : 0;
};

/** bash -c with a clean capture; never echoes the command (it may name secret variables, never their values). */
function sh(cmd, opts = {}) {
  const r = spawnSync("bash", ["-c", cmd], {
    cwd: opts.cwd ?? ROOT,
    env: { ...process.env, ...(opts.env ?? {}) },
    encoding: "utf8",
    timeout: opts.timeout ?? 600_000,
    maxBuffer: 64 * 1024 * 1024,
    input: opts.input ?? "",
  });
  return { code: r.status ?? (r.signal ? 128 : 1), out: r.stdout ?? "", err: r.stderr ?? "" };
}
const tail = (s, n = 12) => String(s).trim().split("\n").slice(-n).map((l) => `      ${l}`).join("\n");
const ops = (args, opts = {}) => sh(`node ${OPS_CLI} ${args}`, opts);

/** KEY=VALUE files (root .env, service .env): values stay in memory, never printed. */
function readEnvFile(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

async function call(method, url, body, headers = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(30_000) };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // text body
  }
  return { status: res.status, headers: res.headers, body: data, text };
}
const getJson = async (url) => {
  // a GET is safe to repeat: after the long Keycloak/rehearsal steps a pooled keep-alive socket can be gone (round-3
  // gate: "fetch failed" in step 14 while catalogo answered); retry network errors twice and name the cause
  let r;
  for (let i = 1; ; i++) {
    try {
      r = await call("GET", url);
      break;
    } catch (err) {
      const cause = err instanceof Error && err.cause ? ` (${err.cause.code ?? err.cause.message ?? err.cause})` : "";
      if (i >= 3) throw new Error(`GET ${url}: ${err instanceof Error ? err.message : String(err)}${cause}`);
      await new Promise((ok) => setTimeout(ok, 1000 * i));
    }
  }
  if (r.status !== 200) throw new Error(`GET ${url} → ${r.status}`);
  return r.body;
};

async function dlqCounts(jsm) {
  const info = await jsm.streams.info("VIJOR_DLQ", { subjects_filter: "dlq.>" });
  const subjects = info.state.subjects ?? {};
  return Object.fromEntries(DLQ_SUBJECTS.map((s) => [s, subjects[s] ?? 0]));
}
const fmtCounts = (c) => Object.entries(c).map(([s, v]) => `${s.slice(4)}=${v}`).join(" ");
const flagsMap = async () => new Map((await getJson(`${CATALOGO}/api/v1/flags`)).map((f) => [f.key, f.implemented]));

const rootEnv = readEnvFile(join(ROOT, ".env"));
const mesaEnv = readEnvFile(join(ROOT, "services/mesa/.env"));
const notifEnv = readEnvFile(join(ROOT, "services/notificaciones/.env"));
const S = { flags: null, dlq: null, nc: null, jsm: null, kcUser: null };

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────────
console.log("\nFase 7 — Producción: revisión local de preparación (no se despliega nada)");
console.log("Requisitos: stack de desarrollo (core + auth + pdf) y los diez servicios listos; imágenes de pnpm images:build;");
console.log("tecnico y portal apagados (RAM); corre bajo el candado de compilación.");
console.log(`Corrida ${stamp} · ${new Date().toISOString()} · memoria disponible ${memAvail()} MB`);

async function main() {
  // ── 0 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(0, "Preparación — rama, stack de desarrollo, nada de staging/prod/obs/borde, memoria, fotos de flags y DLQ", async () => {
    const mem = memAvail();
    say(`MemAvailable ${mem} MB`);
    if (mem < 600) throw new Precondition(`MemAvailable ${mem} MB < 600 MB`);
    const branch = sh("git branch --show-current").out.trim();
    check(BRANCHES.includes(branch), `rama ${branch || "?"} (esperada ${BRANCHES.join(" o ")})`, 0);
    const ps = sh(`docker ps --filter label=com.docker.compose.project=vijor --format '{{.Label "com.docker.compose.service"}}|{{.Status}}'`).out;
    const running = new Map(ps.trim().split("\n").filter(Boolean).map((l) => l.split("|")));
    for (const svc of ["postgres", "nats", "redis", "garage", "keycloak", "gotenberg"]) {
      const st = running.get(svc);
      if (!st || !/^Up/.test(st) || /unhealthy|starting/.test(st)) throw new Precondition(`contenedor ${svc} del stack de desarrollo: ${st ?? "no está corriendo"} (pnpm stack:up)`);
    }
    say("stack de desarrollo: postgres, nats, redis, garage, keycloak, gotenberg arriba y sanos");
    for (const svc of ["caddy", "otel-collector", "prometheus", "loki", "tempo", "grafana", "uptime-kuma"]) {
      check(!running.has(svc), `perfil obs/edge del stack de desarrollo apagado: ${svc}`, 0);
    }
    for (const p of ["vijor-staging", "vijor-prod"]) {
      const n = sh(`docker ps -aq --filter label=com.docker.compose.project=${p} | wc -l`).out.trim();
      check(n === "0", `ningún contenedor del proyecto ${p} (${n})`, 0);
    }
    const notReady = [];
    for (const [svc, port] of SERVICES) {
      const r = await call("GET", `http://localhost:${port}/health/ready`).catch(() => ({ status: 0 }));
      if (r.status !== 200) notReady.push(`${svc}:${r.status}`);
    }
    if (notReady.length) throw new Precondition(`servicios no listos: ${notReady.join(", ")}`);
    say("los diez servicios responden /health/ready");
    const missing = IMAGES.filter((img) => sh(`docker image inspect ${img} >/dev/null 2>&1`).code !== 0);
    if (missing.length && ONLY) say(`aviso (corrida parcial DEMO7_STEPS): faltan imágenes ${missing.join(" ")}`);
    else if (missing.length) {
      throw new Precondition(`faltan imágenes: ${missing.join(" ")} — corre: flock -o -w 3600 /tmp/vijor-build.lock corepack pnpm images:build`);
    }
    if (!missing.length) say(`las ${IMAGES.length} imágenes existen`);
    S.flags = await flagsMap();
    S.nc = await connect({ servers: NATS_URL, name: "demo-phase7" });
    S.jsm = await S.nc.jetstreamManager();
    S.dlq = await dlqCounts(S.jsm);
    say(`flags: ${S.flags.size} (encendidos ${[...S.flags.values()].filter(Boolean).length}) · DLQ: ${fmtCounts(S.dlq)}`);
  });

  // ── 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(1, "Documentos — runbooks, ADR-0015, plan de la fase, inventario de secretos, lista de salida a producción, informe de respaldos", async () => {
    const read = (rel) => (existsSync(join(ROOT, rel)) ? readFileSync(join(ROOT, rel), "utf8") : null);
    // structure agreed with the runbooks lane (§18): exact section lines in all 11 files, exact closing line
    for (const rb of RUNBOOKS) {
      const text = read(`docs/runbooks/${rb}.md`);
      if (!check(text !== null, `docs/runbooks/${rb}.md existe`, 1)) continue;
      const lines = text.replace(/\r/g, "").split("\n");
      const missing = RUNBOOK_HEADINGS.filter((h) => !lines.includes(`## ${h}`));
      check(missing.length === 0, `${rb}.md con los títulos de §18${missing.length ? ` (faltan: ${missing.join(", ")})` : ""}`, 1);
      const last = lines.filter((l) => l.trim() !== "").pop() ?? "";
      check(last === LAST_REVIEWED, `${rb}.md termina con "${LAST_REVIEWED}"`, 1);
    }
    const cut = read("docs/runbooks/cutover.md") ?? "";
    check(/lajavrac\.com/.test(cut) && /TTL/.test(cut) && /go\/no-go/i.test(cut) && /legacy-redirects\.csv/.test(cut), "cutover.md: lajavrac.com intacto, plan DNS/TTL, go/no-go, mapa de redirecciones", 1);
    for (const f of ["docs/adr/ADR-0015-production-topology.md", "docs/phase-7-plan.md", "docs/reports/backup-verification-2026-11.md"]) {
      check(existsSync(join(ROOT, f)), `${f} existe`, 1);
    }
    const inv = (read("docs/runbooks/secrets-inventory.md") ?? "").replace(/\r/g, "");
    const sRows = inv.split("\n").filter((l) => /^\| S[0-9]/.test(l));
    const rows = new Set(sRows.map((l) => Number(/^\| S(\d+)/.exec(l)?.[1])));
    const missingS = Array.from({ length: 25 }, (_, i) => i + 1).filter((i) => !rows.has(i));
    check(sRows.length === 25 && missingS.length === 0, `inventario de secretos: ${sRows.length} filas S1–S25${missingS.length ? ` (faltan S${missingS.join(", S")})` : ""}`, 1);
    const incLines = (read("docs/runbooks/incident.md") ?? "").replace(/\r/g, "").split("\n").filter((l) => /^### Vijor[A-Za-z]+$/.test(l));
    const incNames = new Set(incLines.map((l) => l.slice(4)));
    const noAnchor = ALERTS.filter((a) => !incNames.has(a));
    check(incLines.length === 25 && noAnchor.length === 0, `incident.md con ${incLines.length}/25 anclas de alertas (### Vijor…)${noAnchor.length ? ` — faltan ${noAnchor.join(", ")}` : ""}`, 1);
    const gl = (read("docs/runbooks/go-live-checklist.md") ?? "").replace(/\r/g, "").split("\n");
    const sections = gl.filter((l) => /^## [A-J]\. /.test(l)).map((l) => l[3]);
    check(sections.join("") === "ABCDEFGHIJ", `lista de salida con secciones A–J (${sections.join("")})`, 1);
    const flagRows = new Set(gl.map((l) => /^\| `([a-z0-9_]+)` \|/.exec(l)?.[1]).filter(Boolean));
    const flagKeys = S.flags ? [...S.flags.keys()] : [];
    const notListed = flagKeys.filter((k) => !flagRows.has(k));
    const extra = [...flagRows].filter((k) => !flagKeys.includes(k));
    check(flagKeys.length === 26 && flagRows.size === 26 && notListed.length === 0 && extra.length === 0,
      `lista de salida: ${flagRows.size} filas de flags para los ${flagKeys.length} de GET /flags${notListed.length ? ` (faltan ${notListed.join(", ")})` : ""}${extra.length ? ` (sobran ${extra.join(", ")})` : ""}`, 1);
    for (const e of ["staging", "production", "rehearsal"]) {
      const f = `infra/compose/.env.${e}.example`;
      const r = sh(`git check-ignore -q ${f}`);
      check(existsSync(join(ROOT, f)) && r.code === 1, `${f} existe y git no la ignora (B3)`, 1);
    }
  });

  // ── 2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(2, "Plantillas de entorno — ops env-check de staging, producción y ensayo; política de arranque de producción", async () => {
    for (const [e, extra] of [["staging", ""], ["production", " --env prod"], ["rehearsal", ""]]) {
      const r = ops(`env-check infra/compose/stack.yml infra/compose/${e}.yml --template infra/compose/.env.${e}.example${extra}`);
      if (r.code !== 0) say(tail(r.out + r.err));
      check(r.code === 0, `env-check ${e}: 0 errores`, 2);
      if (e === "production") {
        // Phase 8 (D15): integraciones runs in prod from the first deploy, simulated until Vijor NetOps is real
        const w = (r.out + r.err).split("\n").find((l) => l.includes("netops_simulated"));
        check(Boolean(w), `checkProdBootPolicy: aviso netops_simulated${w ? ` — ${w.trim()}` : " ausente"}`, 2);
      }
    }
  });

  // ── 3 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(3, "Compose válido — staging y producción en T1 y T2, ensayo, ops compose-check (R1–R18), vijor.sh se niega", async () => {
    const r = sh("bash tools/docker/compose-check.sh --skip-env", { timeout: 300_000 });
    for (const l of r.out.split("\n").filter((x) => /✔|✘|SKIPPED/.test(x))) say(l.trim());
    if (r.code !== 0) say(tail(r.err));
    check(r.code === 0, `compose:check exit ${r.code}`, 3);
  });

  // ── 4 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(4, "Imágenes — 17 imágenes, usuario no root, healthcheck, etiqueta de revisión, sin .env, Dockerfiles generados y bases fijadas", async () => {
    for (const img of IMAGES) {
      const r = sh(`docker image inspect -f '{{println .Size}}{{json .Config}}' ${img}`);
      if (!check(r.code === 0, `${img} existe`, 4)) continue;
      const nl = r.out.indexOf("\n");
      const size = r.out.slice(0, nl).trim();
      const cfgJson = r.out.slice(nl + 1).trim();
      const cfg = JSON.parse(cfgJson);
      const user = cfg.User ?? "";
      const nonRoot = user !== "" && !/^(root|0)(:|$)/.test(user);
      const hc = cfg.Healthcheck?.Test?.length > 0;
      const rev = cfg.Labels?.["org.opencontainers.image.revision"] ?? "";
      const shell = img.startsWith("vijor/keycloak") ? "bash" : "sh";
      const env = sh(`docker run --rm --network none --memory 128m --entrypoint ${shell} ${img} -c 'find / -xdev -name .env -not -path "/proc/*" 2>/dev/null | head -1' </dev/null`, { timeout: 120_000 });
      const noEnv = env.code === 0 && env.out.trim() === "";
      check(nonRoot && hc && rev !== "" && rev !== "unknown" && noEnv,
        `${img.padEnd(28)} ${(Number(size) / 1048576).toFixed(0).padStart(5)} MB comprimida · usuario ${user || "root"} · healthcheck ${hc ? "sí" : "NO"} · revisión ${rev || "—"} · .env ${noEnv ? "ninguno" : env.out.trim() || `error ${env.code}`}`, 4);
    }
    const g = sh("node tools/docker/gen-dockerfiles.mjs --check");
    check(g.code === 0, `gen-dockerfiles --check: ${(g.out + g.err).trim().split("\n")[0]}`, 4);
    const dockerfiles = [...SERVICES.map(([s]) => `services/${s}/Dockerfile`), ...["web", "erp", "portal", "tecnico"].map((a) => `apps/${a}/Dockerfile`), "infra/ops/Dockerfile"];
    const badPin = dockerfiles.filter((f) => !readFileSync(join(ROOT, f), "utf8").includes(`ARG NODE_IMAGE=${NODE_PIN}`));
    check(badPin.length === 0, `base Node fijada por digest (§6.1) en ${dockerfiles.length - badPin.length}/${dockerfiles.length} Dockerfiles${badPin.length ? ` — distinta en ${badPin.join(", ")}` : ""}`, 4);
    const kc = readFileSync(join(ROOT, "infra/keycloak/Dockerfile"), "utf8");
    check(kc.includes(KEYCLOAK_DIGEST), "Keycloak base fijada por digest (§6.1)", 4);
    const caddy = readFileSync(join(ROOT, "infra/caddy/Dockerfile"), "utf8");
    const caddyPins = [...caddy.matchAll(/^ARG CADDY(?:_BUILDER)?_IMAGE=(\S+)/gm)].map((m) => m[1]);
    check(caddyPins.length === 2 && caddyPins.every((p) => /@sha256:[0-9a-f]{64}$/.test(p)), `Caddy builder y runtime fijados por digest (${caddyPins.map((p) => p.split("@")[0]).join(", ")})`, 4);
  });

  // ── 5 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(5, "Borde (Caddy) — caddy validate de los tres modos, caddy fmt, rutas y cabeceras por host, redirecciones, caddy-diff", async () => {
    for (const mode of ["tls", "behind_host", "internal"]) {
      const r = sh(`docker run --rm --network none --memory 128m -e CADDY_MODE=${mode} -e APEX=vijornetworks.com -e ADMIN_ALLOW_CIDRS=203.0.113.0/24 -e ACME_EMAIL=ops@example.com vijor/edge:${TAG} caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile </dev/null`, { timeout: 120_000 });
      if (r.code !== 0) say(tail(r.out + r.err, 6));
      check(r.code === 0, `caddy validate modo ${mode}`, 5);
    }
    const fmt = sh(`docker run --rm --network none --memory 128m --entrypoint sh vijor/edge:${TAG} -c 'for f in /etc/caddy/Caddyfile /etc/caddy/snippets/*.caddy; do caddy fmt "$f" 2>/dev/null | diff -q - "$f" >/dev/null || echo "$f"; done' </dev/null`);
    check(fmt.code === 0 && fmt.out.trim() === "", `caddy fmt sin cambios${fmt.out.trim() ? ` (difieren: ${fmt.out.trim().replace(/\n/g, ", ")})` : ""}`, 5);
    const caddyfile = readFileSync(join(ROOT, "infra/caddy/prod/Caddyfile"), "utf8");
    const blocks = siteBlocks(caddyfile);
    const svcUpstream = new RegExp(`\\b(${SERVICES.map(([s]) => s).join("|")}):3000\\b`);
    for (const [host, app] of [["{$APEX}", "web:3100"], ["erp.{$APEX}", "erp:3101"], ["portal.{$APEX}", "portal:3102"], ["tecnico.{$APEX}", "tecnico:3103"]]) {
      const b = blocks.get(host) ?? "";
      const ok = b.includes(`reverse_proxy ${app}`) && !svcUpstream.test(b) && !/\/api\/(catalogo|ventas|clientes|mesa|integraciones|notificaciones|facturacion|contabilidad|mercadeo|reportes)\b/.test(b)
        && b.includes("import no_service_routes") && b.includes("import security_headers") && /import csp_/.test(b);
      check(ok, `host ${host}: solo ${app}, sin rutas de servicios, cabeceras y CSP`, 5);
    }
    const api = blocks.get("api.{$APEX}") ?? "";
    const handles = (api.match(/handle @wh_[a-z]+/g) ?? []).length;
    check(handles === 4 && /handle \/healthz/.test(api) && /respond 404/.test(api), `host api: ${handles} webhooks permitidos + /healthz, todo lo demás 404`, 5);
    const rl = readFileSync(join(ROOT, "infra/caddy/prod/snippets/ratelimit.caddy"), "utf8");
    const zones = (rl.match(/\bzone\s+\S+/g) ?? []).length;
    check(zones >= 4, `zonas de límite de solicitudes definidas (${zones})`, 5);
    const red = ops("render-redirects --check");
    check(red.code === 0, `legacy-redirects.caddy = render de legacy-redirects.csv`, 5);
    const diff = ops("caddy-diff infra/caddy/host/Caddyfile.current infra/caddy/host/Caddyfile.cutover");
    if (diff.code !== 0) say(tail(diff.out + diff.err, 8));
    check(diff.code === 0, "ops caddy-diff actual vs corte: 0 hallazgos (lajavrac/vilmia/www intactos)", 5);
  });

  // ── 6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(6, "Ensayo aislado (opcional) — vijor-rehearsal en 127.0.0.1, dos réplicas, deploy con reversión automática, borde, restauración", async () => {
    const mem = memAvail();
    if (mem < 1400) throw new Skip(`MemAvailable ${mem} MB < 1400 MB`);
    try {
      const up = sh("bash infra/compose/rehearsal.sh up", { timeout: 1_200_000 });
      if (up.code === 3) throw new Skip(`rehearsal.sh up: ${(up.out + up.err).trim().split("\n").pop()}`);
      say(tail(up.out, 10));
      if (!check(up.code === 0, `rehearsal.sh up exit ${up.code}`, 6)) return;
      const chk = sh("bash infra/compose/rehearsal.sh check", { timeout: 1_800_000 });
      for (const l of chk.out.split("\n").filter((x) => /✔|✘|SKIPPED|ok |FAIL|rolled back/i.test(x)).slice(-40)) say(l.trim());
      check(chk.code === 0, `rehearsal.sh check exit ${chk.code}`, 6);
    } finally {
      const down = sh("bash infra/compose/rehearsal.sh down", { timeout: 600_000 });
      const left = sh("docker ps -aq --filter label=com.docker.compose.project=vijor-rehearsal | wc -l").out.trim();
      check(down.code === 0 && left === "0", `rehearsal.sh down: no queda nada del proyecto vijor-rehearsal (${left})`, 6);
    }
  });

  // ── 7 / 8 / 9: backup, drill, Azurite ────────────────────────────────────────────────────────────────────────────
  const S3_ACCESS_KEY = rootEnv.S3_ACCESS_KEY ?? mesaEnv.S3_ACCESS_KEY ?? "";
  const S3_SECRET_KEY = rootEnv.S3_SECRET_KEY ?? mesaEnv.S3_SECRET_KEY ?? "";
  const opsEnv = {
    PGPASSWORD: rootEnv.PG_ADMIN_PASSWORD ?? "",
    PG_ADMIN_USER: rootEnv.PG_ADMIN_USER ?? "vijor_admin",
    S3_ACCESS_KEY,
    S3_SECRET_KEY,
    KEYCLOAK_ADMIN: rootEnv.KEYCLOAK_ADMIN ?? "admin",
    KEYCLOAK_ADMIN_PASSWORD: rootEnv.KEYCLOAK_ADMIN_PASSWORD ?? "",
    // only when the root .env sets it (else, in dev only, ops falls back to the master admin for the realm export)
    VIJOR_OPS_SECRET: rootEnv.VIJOR_OPS_SECRET ?? "",
  };
  const uidgid = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`;
  let recipient = "";
  const opsRun = (target, args, extra = "") =>
    sh(
      `docker run --rm --network vijor_default --memory 512m -u ${uidgid} -v ${DRILL}:${DRILL} ` +
        `-e BACKUP_ENV=dev -e BACKUP_AGE_RECIPIENTS=${recipient} -e BACKUP_AGE_IDENTITY_FILE=${DRILL}/key -e OPS_WORK_DIR=${DRILL}/work ` +
        `-e PGHOST=postgres -e PGUSER="$PG_ADMIN_USER" -e PGPASSWORD -e S3_ENDPOINT=http://garage:3900 -e S3_ACCESS_KEY -e S3_SECRET_KEY ` +
        `-e KEYCLOAK_URL=http://keycloak:8080 -e KEYCLOAK_ADMIN -e KEYCLOAK_ADMIN_PASSWORD -e VIJOR_OPS_SECRET ` +
        (target === "local" ? `-e BACKUP_TARGET=local -e BACKUP_LOCAL_DIR=${DRILL}/target ` : `-e BACKUP_TARGET=azure -e AZURE_BLOB_CONNECTION_STRING -e AZURE_BLOB_CONTAINER=vijor-backups `) +
        `${extra} vijor/ops:${TAG} ${args} </dev/null`,
      { env: opsEnv, timeout: 1_800_000 },
    );
  const drillLeft = () =>
    sh(`docker compose exec -T postgres psql -U "$PG_ADMIN_USER" -d postgres -Atc "select count(*) from pg_database where datname like 'drill\\_%'" </dev/null`, { env: opsEnv }).out.trim();
  let setId = "";

  await runStep(7, "Respaldo — llave age desechable, ops backup al destino local en /tmp: 11 bases, 6 buckets, realm; cifrado y manifiesto", async () => {
    rmSync(DRILL, { recursive: true, force: true });
    mkdirSync(DRILL, { recursive: true, mode: 0o700 });
    chmodSync(DRILL, 0o700);
    const kg = sh(`umask 077; docker run --rm --network none --entrypoint age-keygen vijor/ops:${TAG} > ${DRILL}/key 2>/dev/null; chmod 600 ${DRILL}/key`);
    const keyText = existsSync(`${DRILL}/key`) ? readFileSync(`${DRILL}/key`, "utf8") : "";
    recipient = (/age1[0-9a-z]{58}/.exec(keyText) ?? [""])[0];
    if (!check(kg.code === 0 && recipient !== "" && (statSync(`${DRILL}/key`).mode & 0o777) === 0o600, "llave age desechable en /tmp/vijor-p7-drill/key (modo 600)", 7)) return;
    const t0 = Date.now();
    const r = opsRun("local", "backup --json");
    say(`ops backup exit ${r.code} en ${Math.round((Date.now() - t0) / 1000)} s · ${r.out.trim().split("\n").pop()?.slice(0, 160) ?? ""}`);
    if (!check(r.code === 0, "ops backup --target local", 7)) {
      say(tail(r.err, 8));
      return;
    }
    const envDir = join(DRILL, "target", "dev");
    setId = readdirSync(envDir).filter((d) => /^\d{4}-\d{2}-\d{2}T\d{4}Z$/.test(d)).sort().pop() ?? "";
    const setDir = join(envDir, setId);
    const manifestText = readFileSync(join(setDir, "manifest.json"), "utf8");
    const m = JSON.parse(manifestText);
    const pg = m.items.filter((i) => i.kind === "pg").map((i) => i.name);
    const garage = m.items.filter((i) => i.kind === "garage").map((i) => i.name);
    check(DATABASES.every((d) => pg.includes(d)) && pg.length === 11, `manifiesto: ${pg.length} bases (${DATABASES.filter((d) => !pg.includes(d)).join(", ") || "todas"})`, 7);
    check(BUCKETS.every((b) => garage.includes(b)), `manifiesto: buckets ${garage.join(", ")}`, 7);
    check(m.items.some((i) => i.kind === "keycloak_realm") && m.items.some((i) => i.kind === "pg_globals"), "manifiesto: realm de Keycloak y roles globales", 7);
    check(m.version === 1 && m.setId === setId && m.env === "dev" && m.recipients?.includes(recipient), `manifiesto válido (versión 1, set ${setId}, destinatario de la llave)`, 7);
    const ageFiles = sh(`find ${setDir} -name '*.age' -type f`).out.trim().split("\n").filter(Boolean);
    const notAge = ageFiles.filter((f) => !readFileSync(f).subarray(0, 21).toString("latin1").startsWith("age-encryption.org/v1"));
    check(ageFiles.length === m.items.length && notAge.length === 0, `${ageFiles.length} objetos cifrados, todos empiezan con age-encryption.org/v1`, 7);
    const done = readFileSync(join(setDir, "DONE"), "utf8").trim();
    check(done === createHash("sha256").update(manifestText).digest("hex"), "DONE = sha256(manifest.json)", 7);
  });

  await runStep(8, "Restauración (simulacro) — ops drill: 11 bases drill_* restauradas y comparadas, objetos, realm, limpieza; retención", async () => {
    if (!setId) throw new Error("no hay set del paso 7");
    const t0 = Date.now();
    const r = opsRun("local", `drill --set latest --report-dir ${DRILL}/report`);
    say(`ops drill exit ${r.code} en ${Math.round((Date.now() - t0) / 1000)} s`);
    if (r.code !== 0) say(tail(r.err, 10));
    check(r.code === 0, "ops drill --target local", 8);
    const reportPath = join(DRILL, "report", "report.json");
    if (existsSync(reportPath)) {
      const rep = JSON.parse(readFileSync(reportPath, "utf8"));
      const pgOk = (rep.items ?? []).filter((i) => String(i.key).startsWith("pg/") && i.key !== "pg/globals.sql.age" && i.ok).length;
      check(rep.ok === true && pgOk === 11, `informe: ${pgOk}/11 bases con conteos iguales, objetos y realm OK (resultado ${rep.ok ? "OK" : "FALLÓ"})`, 8);
      check(rep.drillDatabasesLeft === 0, "el simulacro borró sus bases drill_*", 8);
      if (existsSync(join(DRILL, "report", "report.md"))) writeFileSync(join(DRILL, "report.md"), readFileSync(join(DRILL, "report", "report.md")), { mode: 0o600 });
    } else check(false, "informe del simulacro escrito", 8);
    const left = drillLeft();
    check(left === "0", `bases drill_* en Postgres: ${left}`, 8);
    const dry = opsRun("local", "retention --dry-run");
    say(tail(dry.out, 6));
    check(dry.code === 0, "ops retention --dry-run imprime el plan", 8);
    const old = join(DRILL, "target", "dev", "2026-01-01T0700Z");
    mkdirSync(join(old, "pg"), { recursive: true });
    writeFileSync(join(old, "pg", "vijor_catalogo.dump.age"), "x");
    writeFileSync(join(old, "manifest.json"), "{}");
    const ret = opsRun("local", "retention");
    check(ret.code === 0 && !existsSync(old), "un set incompleto viejo (sintético) lo borra ops retention", 8);
    check(existsSync(join(DRILL, "target", "dev", setId, "DONE")), "el set completo del paso 7 se conserva", 8);
  });

  await runStep(9, "Azure con Azurite (opcional) — contenedor vijor-p7-azurite en 127.0.0.1:10000, backup y drill de vijor_catalogo", async () => {
    const mem = memAvail();
    if (mem < 900) throw new Skip(`MemAvailable ${mem} MB < 900 MB`);
    if (!recipient) throw new Skip("sin llave del paso 7");
    const azImage = AZURITE_IMAGE;
    const AZK = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw=="; // Azurite's public dev key
    opsEnv.AZURE_BLOB_CONNECTION_STRING = `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${AZK};BlobEndpoint=http://vijor-p7-azurite:10000/devstoreaccount1;`;
    try {
      const run = sh(`docker run -d --name vijor-p7-azurite --network vijor_default --memory 256m -p 127.0.0.1:10000:10000 ${azImage} azurite-blob --blobHost 0.0.0.0 --skipApiVersionCheck --loose </dev/null`, { timeout: 300_000 });
      if (!check(run.code === 0, `Azurite arriba (${azImage})`, 9)) return;
      for (let i = 0; i < 30; i++) {
        if (sh("curl -s -o /dev/null 127.0.0.1:10000").code === 0) break;
        await sleep(1000);
      }
      const b = opsRun("azure", "backup --only pg:vijor_catalogo --json");
      if (b.code !== 0) say(tail(b.err, 6));
      check(b.code === 0, "ops backup --target azure --only pg:vijor_catalogo", 9);
      const d = opsRun("azure", `drill --only pg:vijor_catalogo --report-dir ${DRILL}/report-az`);
      if (d.code !== 0) say(tail(d.err, 6));
      check(d.code === 0, "ops drill --target azure --only pg:vijor_catalogo", 9);
    } finally {
      sh("docker rm -f vijor-p7-azurite >/dev/null 2>&1");
      delete opsEnv.AZURE_BLOB_CONNECTION_STRING;
      check(sh("docker ps -aq --filter name=vijor-p7-azurite | wc -l").out.trim() === "0", "contenedor vijor-p7-azurite eliminado", 9);
    }
  });

  // ── 10 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(10, "Observabilidad (configuración) — ops render-obs, promtool, amtool, tableros, /metrics de los servicios y de ops", async () => {
    const stack = readFileSync(join(ROOT, "infra/compose/stack.yml"), "utf8");
    const prom = (/image:\s*(prom\/prometheus:\S+)/.exec(stack) ?? [])[1];
    const am = (/image:\s*(prom\/alertmanager:\S+)/.exec(stack) ?? [])[1];
    rmSync(OBS_TMP, { recursive: true, force: true });
    mkdirSync(OBS_TMP, { recursive: true, mode: 0o700 });
    const amEnv = {
      ALERT_EMAIL_TO: "ops@example.com", ALERT_EMAIL_FROM: "alertas@example.com", ALERT_SMTP_SMARTHOST: "smtp.example.com:587",
      ALERT_SMTP_USER: "alertas@example.com", RUNBOOK_BASE_URL: "https://example.com/vijor-erp/blob/main/docs/runbooks",
    };
    // Phase 8: no component is absent by default any more (the RMM-absent rule left with monitoreo); the
    // ABSENT_COMPONENTS mechanism stays generic: rendered empty (the default) and once with an example component
    for (const absent of ["", "mercadeo"]) {
      const out = join(OBS_TMP, absent || "none");
      const r = ops(`render-obs --out ${out}`, { env: { ...amEnv, ABSENT_COMPONENTS: absent } });
      if (!check(r.code === 0, `ops render-obs (ABSENT_COMPONENTS=${absent || "vacío"})`, 10)) {
        say(tail(r.out + r.err, 6));
        continue;
      }
      sh(`chmod -R a+rX ${OBS_TMP}`);
      const rules = readFileSync(join(out, "rules", "vijor.rules.yml"), "utf8");
      const n = (rules.match(/^\s*- alert:/gm) ?? []).length;
      check(n === 25, `${n} reglas de alerta renderizadas`, 10);
      if (absent) check(new RegExp(`consumer_name!~"\\(${absent}\\)-on-\\.\\+"`).test(rules), `A7 excluye los consumidores de ${absent} ausente`, 10);
      else check(!/monitoreo-on-|monitoreo:3000|consumer_name!~/.test(rules), "sin componentes ausentes: A7 sin exclusiones y ninguna regla del servicio de monitoreo retirado", 10);
      const pr = sh(`docker run --rm --network none --memory 128m --entrypoint promtool -v ${out}:/p:ro ${prom} check rules /p/rules/vijor.rules.yml </dev/null`);
      check(pr.code === 0, `promtool check rules (${prom?.split("@")[0]})`, 10);
      const at = sh(`docker run --rm --network none --memory 64m --entrypoint amtool -v ${out}:/a:ro ${am} check-config /a/alertmanager.yml </dev/null`);
      check(at.code === 0, `amtool check-config (${am?.split("@")[0]})`, 10);
    }
    const pc = sh(`docker run --rm --network none --memory 128m --entrypoint promtool -v ${ROOT}/infra/grafana/prod:/etc/prometheus:ro ${prom} check config --syntax-only /etc/prometheus/prometheus.yml </dev/null`);
    check(pc.code === 0, "promtool check config --syntax-only prometheus.yml", 10);
    const dc = ops("dashboards-check infra/grafana/dashboards");
    if (dc.code !== 0) say(tail(dc.out + dc.err, 6));
    check(dc.code === 0, "ops dashboards-check: 0 hallazgos", 10);
    for (const [svc, port] of SERVICES) {
      const r = await call("GET", `http://localhost:${port}/metrics`).catch(() => ({ status: 0, text: "" }));
      const names = new Set([...String(r.text).matchAll(/^# TYPE (\S+)/gm)].map((x) => x[1]));
      const want = [...KIT_METRICS, ...(SERVICE_METRICS[svc] ?? [])];
      const missing = want.filter((x) => !names.has(x));
      check(r.status === 200 && missing.length === 0, `${svc} /metrics: ${names.size} métricas${missing.length ? ` — faltan ${missing.join(", ")}` : ""}`, 10);
    }
    const om = sh(`docker run --rm --network none --memory 128m vijor/ops:${TAG} metrics </dev/null`);
    const missingOps = OPS_METRICS.filter((x) => !om.out.includes(x));
    check(om.code === 0 && missingOps.length === 0, `ops metrics: ${OPS_METRICS.length - missingOps.length}/${OPS_METRICS.length} nombres de §10.1`, 10);
    rmSync(OBS_TMP, { recursive: true, force: true });
  });

  // ── 11 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(11, "Alerta de prueba — Alertmanager → notificaciones /api/v1/ops/alerts: WhatsApp y correo simulados, duplicado, resuelta, sin secreto 401", async () => {
    const secret = notifEnv.OPS_ALERT_WEBHOOK_SECRET ?? "";
    if (!check(secret.length >= 32, "notificaciones tiene OPS_ALERT_WEBHOOK_SECRET (≥ 32 caracteres) en su .env", 11)) return;
    const status = await getJson(`${NOTIF}/api/v1/status`);
    check(status.whatsappMode === "simulated" && status.emailMode === "simulated", `notificaciones simulado (${status.whatsappMode}/${status.emailMode})`, 11);
    const svc = `demo7-${stamp}`;
    const summary = `El servicio ${svc} no responde.`;
    const startsAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const alert = (st) => ({
      status: st,
      labels: { alertname: "VijorServicioCaido", severity: "critical", service: svc, env: "dev" },
      annotations: { summary, description: "Prueba de pnpm demo:phase7: revisa /health/ready del servicio.", runbook_url: "https://example.com/runbooks/incident.md#vijorserviciocaido" },
      startsAt,
      endsAt: st === "firing" ? "0001-01-01T00:00:00Z" : new Date().toISOString(),
      generatorURL: "http://prometheus:9090/graph",
      fingerprint: createHash("sha256").update(svc).digest("hex").slice(0, 16),
    });
    const payload = (st) => ({
      version: "4", status: st, receiver: "notificaciones", groupKey: `{}:{alertname="VijorServicioCaido",service="${svc}"}`, truncatedAlerts: 0,
      groupLabels: { alertname: "VijorServicioCaido", service: svc }, commonLabels: alert(st).labels, commonAnnotations: alert(st).annotations,
      externalURL: "http://alertmanager:9093", alerts: [alert(st)],
    });
    const auth = { authorization: `Bearer ${secret}` };
    const url = `${NOTIF}/api/v1/ops/alerts`;
    const r1 = await call("POST", url, payload("firing"), auth);
    check(r1.status === 202 && r1.body?.queued === 1, `alerta disparada (huella única de la corrida) → ${r1.status} ${JSON.stringify(r1.body)}`, 11);
    const rowsOf = async (code) => {
      const list = await getJson(`${NOTIF}/api/v1/messages?templateCode=${code}&limit=100`);
      return (Array.isArray(list) ? list : list.items ?? []).filter((m) => JSON.stringify(m).includes(svc));
    };
    let fired = [];
    for (let i = 0; i < 30 && fired.length < 2; i++) {
      fired = await rowsOf("alerta_operacion");
      if (fired.length < 2) await sleep(1000);
    }
    const wa = fired.find((m) => m.channel === "whatsapp");
    const em = fired.find((m) => m.channel === "email");
    const waText = JSON.stringify(wa ?? {});
    check(Boolean(wa) && waText.includes("Alerta de operación (desarrollo)") && waText.includes(summary), `WhatsApp interno (simulado): "Alerta de operación (desarrollo): ${summary} …"`, 11);
    check(Boolean(em), "correo interno (simulado) con la misma alerta", 11);
    const r2 = await call("POST", url, payload("firing"), auth);
    check(r2.status === 202 && r2.body?.queued === 0 && r2.body?.deduplicated === 1,`la misma alerta otra vez → deduplicada (${JSON.stringify(r2.body)})`, 11);
    const r3 = await call("POST", url, payload("resolved"), auth);
    check(r3.status === 202 && r3.body?.queued >= 1, `alerta resuelta → ${r3.status} ${JSON.stringify(r3.body)}`, 11);
    let resolved = [];
    for (let i = 0; i < 30 && resolved.length < 1; i++) {
      resolved = (await rowsOf("alerta_operacion_resuelta")).filter((m) => m.channel === "whatsapp");
      if (resolved.length < 1) await sleep(1000);
    }
    check(JSON.stringify(resolved[0] ?? {}).includes(`Resuelta (desarrollo): ${summary}`), `WhatsApp: "Resuelta (desarrollo): ${summary} Duró …"`, 11);
    const r4 = await call("POST", url, payload("firing"));
    check(r4.status === 401, `sin el secreto → ${r4.status}`, 11);
  });

  // ── 12 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(12, "Verificación en dos pasos — usuario cliente desechable, inicio con acr_values=mfa (OTP), código equivocado, sin acr = contraseña", async () => {
    const { totp, secondsToNextPeriod } = await import(pathToFileURL(join(ROOT, "tools/ops/dist/domain/totp.js")).href);
    const kc = new KeycloakFlow(rootEnv);
    const email = `mfa-demo-${stamp}@vijor.test`;
    const pass = randomBytes(18).toString("base64url");
    try {
      S.kcUser = await kc.createCustomer(email, pass, randomUUID());
      say(`usuario ${email} (rol cliente) creado con la API de administración de Keycloak`);
      // 1. acr_values=mfa → OTP setup
      let secret = "";
      {
        const b = new Browser(kc);
        const { verifier, html } = await kc.start(b, "mfa");
        const r = await kc.password(b, html, email, pass);
        const page = r.status === 200 ? await r.text() : "";
        const action = formAction(page, "kc-totp-settings-form", kc);
        check(Boolean(action), "aparece la configuración de OTP (código QR y llave manual)", 12);
        if (!action) return;
        const raw = unhtml(page.match(/name="totpSecret" value="([^"]+)"/)?.[1] ?? "");
        secret = b32enc(Buffer.from(raw));
        const acr = await kc.codeToAcr(await b.post(action, { totp: totp(secret, new Date()), totpSecret: raw, userLabel: "demo7", mode: "" }), verifier);
        check(acr === "mfa", `primer inicio con código válido → acr = ${acr}`, 12);
      }
      // 2. second sign-in: wrong code refused, then (next period, M16) the right one
      {
        const b = new Browser(kc);
        const { verifier, html } = await kc.start(b, "mfa");
        const r = await kc.password(b, html, email, pass);
        const page = r.status === 200 ? await r.text() : "";
        const action = formAction(page, "kc-otp-login-form", kc);
        if (check(Boolean(action), "segundo inicio pide el código", 12)) {
          const good = totp(secret, new Date());
          const w = await b.post(action, { otp: good === "000000" ? "111111" : "000000" });
          const wpage = await w.text();
          const again = formAction(wpage, "kc-otp-login-form", kc);
          check(w.status === 200 && Boolean(again) && !w.headers.get("location"), "código equivocado → página de error, sin código de autorización", 12);
          const wait = secondsToNextPeriod(new Date()) + 1;
          say(`esperando ${wait} s al siguiente periodo TOTP (M16)`);
          await sleep(wait * 1000);
          const acr = await kc.codeToAcr(await b.post(again ?? action, { otp: totp(secret, new Date()) }), verifier);
          check(acr === "mfa", `código correcto → acr = ${acr}`, 12);
        }
      }
      // 3. without acr_values: password only
      {
        const b = new Browser(kc);
        const { verifier, html } = await kc.start(b, null);
        const acr = await kc.codeToAcr(await kc.password(b, html, email, pass), verifier);
        check(acr === "pwd", `sin acr_values → solo contraseña, acr = ${acr}`, 12);
      }
      const cs = await getJson(`${CLIENTES}/api/v1/status`);
      check(cs.portalMfa === false, `clientes /status.portalMfa = ${cs.portalMfa} (PORTAL_MFA_ENFORCED sigue en false)`, 12);
      const flagsTs = readFileSync(join(ROOT, "apps/erp/src/lib/flags.ts"), "utf8");
      const noControl = /export const NO_CONTROL_FLAGS: readonly string\[\] = \["mfa_cuentas"\];/.test(flagsTs);
      const noControlText = (/export const NO_CONTROL = "([^"]+)"/.exec(flagsTs) ?? [])[1];
      const mfaText = (/export const LOCK_GRAPH_MFA = "([^"]+)"/.exec(flagsTs) ?? [])[1];
      check(noControl && noControlText === "Sin control implementado: no se puede publicar todavía",
        `ERP: mfa_cuentas sigue en NO_CONTROL_FLAGS, texto "${noControlText}" (sin cambio, B1)`, 12);
      say(`requisito previo (mfaLock, después del control): "${mfaText ?? "—"}"`);
      const now = await flagsMap();
      check(now.get("mfa_cuentas") === false, "flag mfa_cuentas sigue apagado", 12);
    } finally {
      if (S.kcUser) {
        await kc.deleteUser(S.kcUser).catch(() => undefined);
        say(`usuario ${email} eliminado`);
        S.kcUser = null;
      }
    }
  });

  // ── 13 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(13, "Seguridad — CORS cerrado, ops secret-scan, .env en modo 600 y fuera de git, realm de producción sin secretos, importación (opcional)", async () => {
    const open = [];
    for (const [svc, port] of SERVICES) {
      const r = await call("OPTIONS", `http://localhost:${port}/api/v1/status`, undefined, { origin: "https://evil.example", "access-control-request-method": "POST" }).catch(() => null);
      if (!r || r.headers.get("access-control-allow-origin")) open.push(svc);
    }
    check(open.length === 0, `preflight desde un origen ajeno a los diez servicios: sin Access-Control-Allow-Origin${open.length ? ` (abiertos: ${open.join(", ")})` : ""}`, 13);
    const ss = ops("secret-scan");
    if (ss.code !== 0) say(tail(ss.out + ss.err, 10));
    check(ss.code === 0, "ops secret-scan (archivos versionados, plantillas incluidas): 0 hallazgos", 13);
    const envs = sh("find . -name .env -not -path '*/node_modules/*' -not -path './.git/*'").out.trim().split("\n").filter(Boolean);
    const loose = envs.filter((f) => (statSync(join(ROOT, f)).mode & 0o077) !== 0);
    const tracked = sh("git ls-files | grep -E '(^|/)\\.env$' || true").out.trim();
    check(loose.length === 0 && tracked === "", `${envs.length} archivos .env en modo 600 y ninguno en git${loose.length ? ` (abiertos: ${loose.join(", ")})` : ""}${tracked ? ` (versionados: ${tracked})` : ""}`, 13);
    const { findSecrets } = await import(pathToFileURL(join(ROOT, "tools/ops/dist/domain/realm.js")).href);
    const found = findSecrets(JSON.parse(readFileSync(join(ROOT, "infra/keycloak/realm-vijor.production.json"), "utf8")));
    check(found.length === 0, `realm-vijor.production.json: findSecrets = [${found.slice(0, 3).join(", ")}]`, 13);
    // check-realm.sh decides itself (memory ≥ 1300 MB, no other JVM than the dev Keycloak, image present):
    // exit 0 = OK, 1 = failed, 2 = SKIPPED ("IMPORT CHECK SKIPPED (<reason>)")
    const kcc = sh("bash infra/keycloak/check-realm.sh", { timeout: 900_000 });
    say(tail(kcc.out, 6));
    if (kcc.code === 2) {
      const reason = (/IMPORT CHECK SKIPPED \(([^)]*)\)/.exec(kcc.out + kcc.err) ?? [])[1] ?? "sin motivo";
      skip(13, `importación del realm (opcional): ${reason}`);
    } else {
      if (kcc.code !== 0) say(tail(kcc.err, 6));
      check(kcc.code === 0, `importación del realm de producción en un Keycloak desechable (check-realm.sh exit ${kcc.code})`, 13);
    }
  });

  // ── 14 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await runStep(14, "Promesas y colas — GET /flags igual que en el paso 0, ningún flag nuevo, DLQ sin cambios", async () => {
    const now = await flagsMap();
    const changed = [...new Set([...now.keys(), ...S.flags.keys()])].filter((k) => now.get(k) !== S.flags.get(k));
    check(changed.length === 0 && now.size === S.flags.size, `GET /flags igual (${now.size} flags${changed.length ? `; cambiaron ${changed.join(", ")}` : ""})`, 14);
    const after = await dlqCounts(S.jsm);
    const grown = DLQ_SUBJECTS.filter((s) => after[s] !== S.dlq[s]);
    check(grown.length === 0, `DLQ sin cambios (${fmtCounts(after)})`, 14);
  });
}

// ── Keycloak scripted login (authorization code + PKCE, form scraping; adapted from the Keycloak lane's proof) ─────
const unhtml = (s) => s.replace(/&amp;/g, "&").replace(/&#x3D;/g, "=").replace(/&quot;/g, '"');
const b32enc = (buf) => {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  let o = "";
  for (let i = 0; i < bits.length; i += 5) o += A[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return o;
};
const decodeJwt = (jwt) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
function formAction(html, id, kc) {
  const m = html.match(new RegExp(`<form[^>]*id="${id}"[^>]*action="([^"]+)"`)) || html.match(new RegExp(`<form[^>]*action="([^"]+)"[^>]*id="${id}"`));
  return m ? kc.local(m[1]) : null;
}
class Browser {
  constructor(kc) {
    this.kc = kc;
    this.jar = new Map();
  }
  store(res) {
    for (const c of res.headers.getSetCookie()) {
      const kv = c.split(";")[0];
      const i = kv.indexOf("=");
      const k = kv.slice(0, i);
      const v = kv.slice(i + 1);
      if (!v || /max-age=0/i.test(c)) this.jar.delete(k);
      else this.jar.set(k, v);
    }
  }
  async req(url, init = {}) {
    const r = await fetch(url, { ...init, redirect: "manual", headers: { ...(init.headers ?? {}), cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ") }, signal: AbortSignal.timeout(30_000) });
    this.store(r);
    return r;
  }
  async settle(r) {
    for (let i = 0; i < 10 && (r.status === 302 || r.status === 303); i++) {
      const loc = r.headers.get("location");
      if (!loc || loc.startsWith(this.kc.redirect)) break;
      r = await this.req(this.kc.local(new URL(loc, KC).href));
    }
    return r;
  }
  async post(url, fields) {
    return this.settle(await this.req(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) }));
  }
}
class KeycloakFlow {
  constructor(env) {
    this.env = env;
    this.redirect = `${env.PORTAL_URL || "https://portal.vijor.test"}/api/auth/callback/keycloak`;
  }
  local(u) {
    return unhtml(u).replace(/^https?:\/\/[^/]+/, KC);
  }
  async adminToken() {
    const r = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: this.env.KEYCLOAK_ADMIN || "admin", password: this.env.KEYCLOAK_ADMIN_PASSWORD || "" }),
    });
    if (!r.ok) throw new Error(`token de administración de Keycloak → ${r.status}`);
    return (await r.json()).access_token;
  }
  async admin(method, path, body) {
    const r = await fetch(`${KC}/admin/realms/vijor${path}`, {
      method,
      headers: { Authorization: `Bearer ${await this.adminToken()}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`Keycloak ${method} ${path} → ${r.status}`);
    return t ? JSON.parse(t) : null;
  }
  async createCustomer(email, password, accountId) {
    await this.admin("POST", "/users", { username: email, email, emailVerified: true, enabled: true, firstName: "TEST DEMO7", lastName: "MFA", attributes: { accountId: [accountId] }, credentials: [{ type: "password", value: password, temporary: false }] });
    const id = (await this.admin("GET", `/users?exact=true&email=${encodeURIComponent(email)}`))[0].id;
    await this.admin("POST", `/users/${id}/role-mappings/realm`, [await this.admin("GET", "/roles/cliente")]);
    return id;
  }
  deleteUser(id) {
    return this.admin("DELETE", `/users/${id}`);
  }
  async start(b, acr) {
    const verifier = randomBytes(32).toString("base64url");
    const q = new URLSearchParams({
      client_id: "portal", response_type: "code", scope: "openid", redirect_uri: this.redirect, state: randomUUID(), nonce: randomUUID(),
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...(acr ? { acr_values: acr } : {}),
    });
    const r = await b.req(`${KC}/realms/vijor/protocol/openid-connect/auth?${q}`);
    if (r.status !== 200) throw new Error(`página de inicio de Keycloak → ${r.status}`);
    return { verifier, html: await r.text() };
  }
  async password(b, html, user, pass) {
    const action = formAction(html, "kc-form-login", this);
    if (!action) throw new Error("no aparece el formulario de usuario y contraseña");
    return b.post(action, { username: user, password: pass, credentialId: "" });
  }
  async codeToAcr(r, verifier) {
    if (r.status !== 302) return `sin redirección (${r.status})`;
    const loc = new URL(r.headers.get("location"));
    const code = loc.searchParams.get("code");
    if (!code) return `sin código (${loc.searchParams.get("error") ?? "?"})`;
    const t = await fetch(`${KC}/realms/vijor/protocol/openid-connect/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: "portal", code, redirect_uri: this.redirect, code_verifier: verifier }),
    });
    if (!t.ok) return `intercambio de código → ${t.status}`;
    return decodeJwt((await t.json()).access_token).acr;
  }
}

/** Top-level site blocks of a Caddyfile: address line → body (brace counting; comments stripped). */
function siteBlocks(text) {
  const blocks = new Map();
  const lines = text.split("\n").map((l) => l.replace(/(^|\s)#.*$/, ""));
  let depth = 0;
  let current = null;
  let body = [];
  for (const line of lines) {
    const t = line.trim();
    if (depth === 0 && t.endsWith("{") && t !== "{") {
      current = t.slice(0, -1).trim().replace(/^\{\$SITE_SCHEME\}/, "");
      body = [];
    } else if (current !== null) body.push(line);
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    // `{$VAR}` placeholders open and close on the same line, so they never change the depth
    if (depth === 0 && current !== null) {
      blocks.set(current, body.join("\n"));
      current = null;
    }
  }
  return blocks;
}

// ── entry point ─────────────────────────────────────────────────────────────────────────────────────────────────
let code = 0;
try {
  await main();
} catch (err) {
  if (err instanceof Precondition) {
    console.log(`   \x1b[31m✘ precondición: ${err.message}\x1b[0m`);
    console.log("\nNo se desplegó nada. Exit 2 (falta una precondición).");
    code = 2;
  } else {
    console.log(`   \x1b[31m✘ error inesperado: ${err instanceof Error ? err.stack : String(err)}\x1b[0m`);
    code = 1;
  }
} finally {
  sh("docker rm -f vijor-p7-azurite >/dev/null 2>&1");
  rmSync(OBS_TMP, { recursive: true, force: true });
  rmSync(join(DRILL, "work"), { recursive: true, force: true });
  rmSync(join(DRILL, "key"), { force: true });
  if (S.nc) await S.nc.close().catch(() => undefined);
}

if (code !== 2) {
  step(15, "Resumen");
  ran.add(15);
  const verified = [...ran].filter((n) => !failures.has(n) && (!skipped.has(n) || OPTIONAL.has(n) || n === 13)).length;
  for (const [n, labels] of failures) say(`paso ${n}: ${labels.length} verificación(es) fallida(s)`);
  if (skipped.size) say(`SKIPPED: ${[...skipped].map(([n, r]) => `paso ${n} — ${r}`).join(" · ")}`);
  if (existsSync(join(DRILL, "report.md"))) say(`informe del simulacro: ${join(DRILL, "report.md")} (la llave desechable ya se borró)`);
  const expected = ONLY ? new Set([0, 15, ...ONLY]).size : TOTAL_STEPS;
  const allOk = failures.size === 0 && ran.size === expected && [...skipped.keys()].every((n) => OPTIONAL.has(n) || n === 13);
  console.log(`\nFase 7: ${verified}/${expected} pasos verificados${ONLY ? " (corrida parcial DEMO7_STEPS, no vale como demo)" : ""}${skipped.size ? ` (${skipped.size} SKIPPED con motivo)` : ""}. No se desplegó nada.\n`);
  code = allOk ? 0 : 1;
}
process.exit(code);
