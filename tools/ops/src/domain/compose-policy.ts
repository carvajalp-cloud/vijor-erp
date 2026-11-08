// Compose policy R1–R18 (CONTRACT §7.5, §13.1.5) on `docker compose config --format json` of staging/production.
import { checkProdBootPolicy, PG_MODULES } from "./env-template.js";
import { finding, isRecord, type Finding } from "./findings.js";
import { SECRET_PATTERNS } from "./secret-scan.js";
import { VIJOR_SERVICES } from "./template.js";

/** Data writers keep a writable root filesystem; web and erp too (Next ISR/image cache, D9 / critique M5). */
export const READ_ONLY_EXCEPTIONS: readonly string[] = ["postgres", "keycloak", "garage", "grafana", "loki", "tempo", "prometheus", "uptime-kuma", "alertmanager", "web", "erp"];
/** Entrypoints that switch uid (postgres, redis) and the collector reading root-owned Docker logs. */
export const CAP_DROP_EXCEPTIONS: readonly string[] = ["postgres", "redis", "otel-collector"];
/** Components that may run as root, each with its reason (critique M9). */
export const ROOT_USER_EXCEPTIONS: Readonly<Record<string, string>> = {
  postgres: "the entrypoint drops to the postgres user",
  redis: "the entrypoint drops to the redis user",
  "otel-collector": 'user "0" to read root-owned container logs through a read-only mount; no Docker socket',
  nats: "the official image runs as root; cap_drop ALL and only the internal data network",
  garage: "scratch image with a root-owned data directory; cap_drop ALL",
  "nats-init": "one-shot nats-box that creates the streams and exits",
  "uptime-kuma": "the 1.23 image runs as root; cap_drop ALL",
};
/** Besides infra, services and ops, only the NATS exporter joins the internal `data` network. */
export const DATA_NETWORK_EXTRA: readonly string[] = ["nats-exporter"];
export const ONE_SHOTS: readonly string[] = ["nats-init", "garage-init", "obs-config"];
export const INFRA_COMPONENTS: readonly string[] = ["postgres", "nats", "nats-init", "redis", "garage", "garage-init", "keycloak", "gotenberg"];
export const APP_COMPONENTS: readonly string[] = ["web", "erp", "portal", "tecnico"];
/** Components that reach the public hostnames from inside the stack (T2 needs host-gateway entries for them). */
export const HAIRPIN_COMPONENTS: readonly string[] = ["erp", "portal", "tecnico", "web", "clientes"];
/** File streams created by infra/nats/init.sh (each reserves STREAM_MAX_BYTES against max_file_store). */
export const NATS_FILE_STREAMS = 11;

const UNITS: Readonly<Record<string, number>> = { "": 1, b: 1, k: 1024, kb: 1024, kib: 1024, m: 1024 ** 2, mb: 1024 ** 2, mib: 1024 ** 2, g: 1024 ** 3, gb: 1024 ** 3, gib: 1024 ** 3, t: 1024 ** 4, tb: 1024 ** 4, tib: 1024 ** 4 };

/** "512MB" | "8GB" | "1024" → bytes (base 1024); throws on anything else. */
export function parseByteSize(value: string | number): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) throw new Error(`invalid byte size: ${value}`);
    return Math.round(value);
  }
  const m = /^\s*(\d+(?:\.\d+)?)\s*([a-zA-Z]*)\s*$/.exec(value);
  const factor = m ? UNITS[(m[2] ?? "").toLowerCase()] : undefined;
  if (!m || factor === undefined) throw new Error(`invalid byte size: ${value}`);
  return Math.round(Number(m[1]) * factor);
}

/** Text of a scalar compose value (null/undefined → ""). */
function scalar(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return v === null || v === undefined ? "" : JSON.stringify(v);
}

function isFirstParty(image: string): boolean {
  return image.startsWith("vijor/") || image.includes("/vijor/");
}

function envOf(svc: Record<string, unknown>): Record<string, string> {
  const env = svc["environment"];
  const out: Record<string, string> = {};
  if (isRecord(env)) {
    for (const [k, v] of Object.entries(env)) out[k] = scalar(v);
  } else if (Array.isArray(env)) {
    for (const item of env) {
      if (typeof item !== "string") continue;
      const i = item.indexOf("=");
      if (i > 0) out[item.slice(0, i)] = item.slice(i + 1);
      else out[item] = "";
    }
  }
  return out;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function networksOf(svc: Record<string, unknown>): Map<string, Record<string, unknown>> {
  const n = svc["networks"];
  const out = new Map<string, Record<string, unknown>>();
  if (Array.isArray(n)) for (const name of stringList(n)) out.set(name, {});
  else if (isRecord(n)) for (const [k, v] of Object.entries(n)) out.set(k, isRecord(v) ? v : {});
  return out;
}

function aliasesOf(svc: Record<string, unknown>): string[] {
  return [...networksOf(svc).values()].flatMap((n) => stringList(n["aliases"]));
}

/** extra_hosts as [host, target] pairs (list "h=ip" / "h:ip" or mapping). */
function extraHostsOf(svc: Record<string, unknown>): [string, string][] {
  const eh = svc["extra_hosts"];
  if (Array.isArray(eh)) {
    return stringList(eh).map((e) => {
      const i = e.search(/[=:]/);
      return i < 0 ? [e, ""] : [e.slice(0, i), e.slice(i + 1)];
    });
  }
  if (isRecord(eh)) {
    return Object.entries(eh).flatMap(([h, v]) => (Array.isArray(v) ? stringList(v).map((t): [string, string] => [h, t]) : [[h, scalar(v)] as [string, string]]));
  }
  return [];
}

function memoryLimit(svc: Record<string, unknown>): number | null {
  const deploy = svc["deploy"];
  const resources = isRecord(deploy) ? deploy["resources"] : undefined;
  const limits = isRecord(resources) ? resources["limits"] : undefined;
  const raw = isRecord(limits) ? limits["memory"] : undefined;
  const value = raw ?? svc["mem_limit"];
  if (typeof value !== "string" && typeof value !== "number") return null;
  try {
    return parseByteSize(value);
  } catch {
    return null;
  }
}

function portsOf(svc: Record<string, unknown>): { hostIp: string; target: number; published: string }[] {
  const ports = svc["ports"];
  if (!Array.isArray(ports)) return [];
  return ports.map((p: unknown) => {
    if (isRecord(p)) {
      return { hostIp: typeof p["host_ip"] === "string" ? p["host_ip"] : "", target: Number(p["target"]), published: scalar(p["published"]) };
    }
    const parts = scalar(p).split(":");
    const target = Number((parts.pop() ?? "").split("/")[0]);
    const published = parts.pop() ?? "";
    return { hostIp: parts.join(":"), target, published };
  });
}

function volumeMentionsSocket(v: unknown): boolean {
  if (typeof v === "string") return v.includes("docker.sock");
  if (isRecord(v)) return [v["source"], v["target"]].some((x) => typeof x === "string" && x.includes("docker.sock"));
  return false;
}

export function checkCompose(config: unknown, opts: { env: "staging" | "prod"; topology: "T1" | "T2" }): Finding[] {
  const out: Finding[] = [];
  if (!isRecord(config) || !isRecord(config["services"])) return [finding("R0_config", "$", "Not a `docker compose config --format json` document.")];
  const services = Object.entries(config["services"]).filter((e): e is [string, Record<string, unknown>] => isRecord(e[1]));
  const byName = new Map(services);
  const networks = isRecord(config["networks"]) ? config["networks"] : {};
  const dataAllowed = new Set<string>([...INFRA_COMPONENTS, ...VIJOR_SERVICES, "ops", ...DATA_NETWORK_EXTRA]);

  // R14 project name
  const expectedName = opts.env === "prod" ? "vijor-prod" : "vijor-staging";
  if (config["name"] !== expectedName) out.push(finding("R14_project", "name", `Project name must be ${expectedName}.`));

  for (const [name, svc] of services) {
    const at = `services.${name}`;
    const image = typeof svc["image"] === "string" ? svc["image"] : "";
    const oneShot = ONE_SHOTS.includes(name);

    // R1 healthcheck (compose, or the HEALTHCHECK of a first-party image — checked by demo step 4)
    if (!oneShot) {
      const hc = svc["healthcheck"];
      const disabled = isRecord(hc) && (hc["disable"] === true || stringList(hc["test"])[0] === "NONE");
      const declared = isRecord(hc) && !disabled && hc["test"] !== undefined;
      if (disabled || (!declared && !isFirstParty(image))) out.push(finding("R1_healthcheck", at, `${name} needs a healthcheck.`));
    }
    // R2 memory limit (long-running components)
    if (!oneShot && !(memoryLimit(svc) !== null && (memoryLimit(svc) ?? 0) > 0)) out.push(finding("R2_memory", at, `${name} needs a memory limit.`));
    // R3 read-only root filesystem
    if (svc["read_only"] !== true && !READ_ONLY_EXCEPTIONS.includes(name)) out.push(finding("R3_read_only", at, `${name} must run with read_only: true.`));
    // R4 cap_drop ALL
    if (!stringList(svc["cap_drop"]).includes("ALL") && !CAP_DROP_EXCEPTIONS.includes(name)) out.push(finding("R4_cap_drop", at, `${name} must drop all capabilities.`));
    // R5 no-new-privileges
    if (!stringList(svc["security_opt"]).some((o) => /^no-new-privileges(?:[:=]true)?$/.test(o))) out.push(finding("R5_no_new_privileges", at, `${name} needs security_opt no-new-privileges:true.`));
    // R6 non-root user
    const user = typeof svc["user"] === "string" ? svc["user"].trim() : svc["user"] === undefined ? undefined : scalar(svc["user"]);
    const isRoot = user !== undefined && (user === "" || user === "0" || user === "root" || user.startsWith("0:") || user.startsWith("root:"));
    const rootAllowed = Object.prototype.hasOwnProperty.call(ROOT_USER_EXCEPTIONS, name);
    if (!rootAllowed && (isRoot || (user === undefined && !isFirstParty(image)))) out.push(finding("R6_user", at, `${name} must run as a non-root user.`));
    // R7 ports: only the edge publishes
    const ports = portsOf(svc);
    if (name !== "edge" && ports.length > 0) out.push(finding("R7_ports", at, `${name} must not publish ports (only edge).`));
    if (name === "edge") {
      const ok =
        opts.topology === "T1"
          ? ports.length === 2 && [80, 443].every((p) => ports.some((x) => x.target === p && x.published === String(p) && ["", "0.0.0.0", "::"].includes(x.hostIp)))
          : ports.length === 1 && ports[0]?.target === 8088 && ports[0].published === "8088" && ports[0].hostIp === "127.0.0.1";
      if (!ok) out.push(finding("R7_ports", at, opts.topology === "T1" ? "edge publishes exactly 80:80 and 443:443 in T1." : "edge publishes exactly 127.0.0.1:8088:8088 in T2."));
    }
    // R8 image pin
    const [ref, digest] = image.split("@");
    const lastSlash = (ref ?? "").lastIndexOf("/");
    const colon = (ref ?? "").indexOf(":", lastSlash + 1);
    const tag = colon >= 0 ? (ref ?? "").slice(colon + 1) : "";
    if (image === "" || tag === "" || tag === "latest") out.push(finding("R8_image", at, `${name} needs an explicit tag other than latest.`));
    else if (!isFirstParty(image) && !(digest ?? "").startsWith("sha256:")) out.push(finding("R8_image", at, `${name} (third-party image) needs a sha256 digest.`));
    // R9 restart policy
    const restart = svc["restart"];
    if (oneShot ? !(restart === undefined || restart === "no") : restart !== "unless-stopped") {
      out.push(finding("R9_restart", at, oneShot ? `${name} is a one-shot: restart "no".` : `${name} needs restart: unless-stopped.`));
    }
    // R10 logging
    const logging = svc["logging"];
    const lo = isRecord(logging) && isRecord(logging["options"]) ? logging["options"] : {};
    const labels = typeof lo["labels"] === "string" ? lo["labels"].split(",").map((s) => s.trim()) : [];
    if (!isRecord(logging) || logging["driver"] !== "json-file" || lo["max-size"] === undefined || lo["max-file"] === undefined || !labels.includes("com.docker.compose.service")) {
      out.push(finding("R10_logging", at, `${name} needs json-file logging with max-size, max-file and labels com.docker.compose.service.`));
    }
    // R11 data network membership
    if (networksOf(svc).has("data") && !dataAllowed.has(name)) out.push(finding("R11_data_network", at, `${name} must not join the internal data network.`));
    // R12 privileged / Docker socket
    if (svc["privileged"] === true) out.push(finding("R12_privileged", at, `${name} must not be privileged.`));
    if (Array.isArray(svc["volumes"]) && svc["volumes"].some(volumeMentionsSocket)) out.push(finding("R12_privileged", at, `${name} must not mount the Docker socket.`));
    // R13 no secret-looking value
    for (const [key, value] of Object.entries(envOf(svc))) {
      if (SECRET_PATTERNS.some(({ re }) => new RegExp(re.source).test(value))) out.push(finding("R13_secret", `${at}.environment.${key}`, `${key} looks like a real secret; templates carry placeholders only.`));
    }
    // R14 container_name
    if (svc["container_name"] !== undefined) out.push(finding("R14_project", at, `${name} must not set container_name.`));
  }

  // R11 the data network is internal
  const data = networks["data"];
  if (!isRecord(data) || data["internal"] !== true) out.push(finding("R11_data_network", "networks.data", "Network data must exist with internal: true."));

  // R15 NATS byte reservation
  const nats = byName.get("nats");
  const natsInit = byName.get("nats-init");
  if (nats && natsInit) {
    const store = envOf(nats)["NATS_MAX_FILE_STORE"];
    const stream = envOf(natsInit)["STREAM_MAX_BYTES"] || "2GB";
    try {
      if (!store) throw new Error("NATS_MAX_FILE_STORE missing");
      if (NATS_FILE_STREAMS * parseByteSize(stream) > parseByteSize(store)) {
        out.push(finding("R15_nats_reservation", "services.nats-init", `${NATS_FILE_STREAMS} × STREAM_MAX_BYTES (${stream}) exceeds NATS_MAX_FILE_STORE (${store}).`));
      }
    } catch (e) {
      out.push(finding("R15_nats_reservation", "services.nats", `Cannot check the JetStream reservation: ${(e as Error).message}.`));
    }
  }

  // R16 postgres role passwords
  const pg = byName.get("postgres");
  if (pg) {
    const env = envOf(pg);
    for (const m of PG_MODULES) {
      const key = `PG_PASS_${m.toUpperCase()}`;
      const v = env[key];
      if (!v || v === `${m}_dev_password`) out.push(finding("R16_pg_passwords", `services.postgres.environment.${key}`, `postgres needs ${key} (never the dev fallback).`));
    }
  }

  // R17 production boot policy on the rendered environments
  const envs: Record<string, Record<string, string>> = {};
  for (const [name, svc] of services) envs[name] = envOf(svc);
  for (const f of checkProdBootPolicy(envs, opts.env)) {
    if (f.severity === "error") out.push(finding("R17_boot_policy", `services.${f.path}`, `${f.code}: ${f.message}`));
  }

  // R18 topology
  const edge = byName.get("edge");
  if (edge) {
    const aliases = aliasesOf(edge);
    const apex = envOf(edge)["APEX"] || [...aliases].sort((a, b) => a.split(".").length - b.split(".").length || a.localeCompare(b))[0] || "";
    if (opts.topology === "T1") {
      const required = [apex, `erp.${apex}`, `portal.${apex}`, `tecnico.${apex}`, `id.${apex}`, `api.${apex}`];
      const absent = required.filter((h) => !aliases.includes(h));
      if (apex === "" || absent.length > 0) out.push(finding("R18_topology", "services.edge", `T1: edge needs the aliases ${required.join(", ")}.`));
      for (const [name, svc] of services) {
        if (extraHostsOf(svc).length > 0) out.push(finding("R18_topology", `services.${name}`, `T1: ${name} must not set extra_hosts.`));
      }
    } else {
      if (aliases.length > 0) out.push(finding("R18_topology", "services.edge", "T2: edge has no network aliases."));
      for (const name of HAIRPIN_COMPONENTS) {
        const svc = byName.get(name);
        if (!svc) continue;
        const ok = extraHostsOf(svc).some(([h, t]) => t === "host-gateway" && (apex ? h === `id.${apex}` : h.startsWith("id.")));
        if (!ok) out.push(finding("R18_topology", `services.${name}`, `T2: ${name} needs extra_hosts id.<apex>:host-gateway.`));
      }
    }
  }
  return out;
}
