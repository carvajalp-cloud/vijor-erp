// Env templates (`infra/compose/.env.<env>.example`) against the compose files, and the production boot policy of
// the services (CONTRACT §13.1.8, critique B4/M10/m5).
import { finding, type Finding } from "./findings.js";

export interface VarRef {
  name: string;
  required: boolean;
  hasDefault: boolean;
}

/** The ten module database roles + Keycloak (infra/postgres/init/01-databases.sh). */
export const PG_MODULES = [
  "catalogo",
  "ventas",
  "clientes",
  "mesa",
  "integraciones",
  "notificaciones",
  "facturacion",
  "contabilidad",
  "mercadeo",
  "reportes",
  "keycloak",
] as const;
export const PG_PASS_VARS: readonly string[] = PG_MODULES.map((m) => `PG_PASS_${m.toUpperCase()}`);

/**
 * Secret variables of the inventory (secrets-inventory.md S1–S25). Identifiers that are not secret (user names,
 * URLs, provider names, phone-number and merchant ids, sender addresses, public age recipients) are left out on
 * purpose: their template values may be filled.
 */
export const SECRET_VARS: ReadonlySet<string> = new Set<string>([
  "PG_ADMIN_PASSWORD", // S1
  ...PG_PASS_VARS, // S2
  "REDIS_PASSWORD", // S3
  "NATS_PASSWORD", // S4
  "GARAGE_RPC_SECRET", // S5
  "GARAGE_ADMIN_TOKEN",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "KEYCLOAK_ADMIN_PASSWORD", // S6
  "KC_BOOTSTRAP_ADMIN_PASSWORD",
  "CLIENTES_SERVICE_SECRET", // S7
  "KEYCLOAK_CLIENT_SECRET",
  "VIJOR_OPS_SECRET",
  "AUTH_SECRET_ERP", // S8
  "AUTH_SECRET_PORTAL",
  "AUTH_SECRET_TECNICO",
  "AUTH_SECRET",
  "WHATSAPP_TOKEN", // S9
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_VERIFY_TOKEN",
  "SMTP_URL", // S10 (carries the relay credentials)
  "KC_SMTP_PASSWORD",
  "ALERT_SMTP_PASSWORD",
  "GRAPH_CLIENT_SECRET", // S11
  "NETOPS_API_TOKEN", // S12 (Vijor NetOps integration; NETOPS_API_URL is config)
  "NETOPS_WEBHOOK_SECRET",
  "PAC_API_KEY", // S13
  "PAC_WEBHOOK_SECRET",
  "YAPPY_SECRET_KEY", // S14
  "YAPPY_WEBHOOK_SECRET",
  "CARD_API_KEY", // S15
  "CARD_WEBHOOK_SECRET",
  "ACH_API_KEY", // S16
  "ACH_WEBHOOK_SECRET",
  "TURNSTILE_SECRET", // S17
  "AZURE_BLOB_SAS_URL", // S18
  "AZURE_BLOB_CONNECTION_STRING",
  "GRAFANA_ADMIN_PASSWORD", // S20
  "OPS_ALERT_WEBHOOK_SECRET", // S21
  "KUMA_METRICS_KEY", // S22
  "CADDY_DNS_API_TOKEN", // S24
  "GHCR_TOKEN", // S25
]);

/** Public values every staging/prod template must fill (critique m5). */
export const PUBLIC_VALUES: readonly string[] = ["ITBMS_RATE", "ITBMS_RATE_SINCE", "MARKETING_SITE_HOSTS", "PUBLIC_SITE_URL", "APEX", "TOPOLOGY", "ENV_NAME"];

const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;

/** Variables referenced by a compose file: ${NAME}, ${NAME:-x}, ${NAME-x}, ${NAME:?msg}, ${NAME?msg}, $NAME; `$$` is an escape. */
export function varsReferenced(composeYaml: string): VarRef[] {
  const refs = new Map<string, VarRef>();
  const note = (name: string, required: boolean, hasDefault: boolean): void => {
    const prev = refs.get(name);
    refs.set(name, { name, required: required || (prev?.required ?? false), hasDefault: hasDefault || (prev?.hasDefault ?? false) });
  };
  const text = composeYaml
    .split(/\r?\n/)
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n");
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) !== "$") continue;
    const next = text.charAt(i + 1);
    if (next === "$") {
      i++;
      continue;
    }
    if (next === "{") {
      NAME.lastIndex = i + 2;
      const m = NAME.exec(text);
      if (!m) continue;
      const after = text.slice(NAME.lastIndex, NAME.lastIndex + 2);
      if (after.startsWith(":-") || after.startsWith("-")) note(m[0], false, true);
      else note(m[0], true, false); // `}`, `:?`, `?` (and `:+`/`+`, which compose treats as "set" checks)
      i = NAME.lastIndex - 1; // keep scanning inside a default: `${A:-${B}}` also references B
      continue;
    }
    NAME.lastIndex = i + 1;
    const m = NAME.exec(text);
    if (m) {
      note(m[0], true, false);
      i = NAME.lastIndex - 1;
    }
  }
  return [...refs.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** `KEY=VALUE` lines of an env file (comments and blank lines skipped; `export ` and surrounding quotes accepted). */
export function parseEnvLines(text: string): { key: string; value: string; line: number }[] {
  const out: { key: string; value: string; line: number }[] = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) return;
    let value = (m[2] ?? "").trim();
    const q = value.charAt(0);
    if (value.length >= 2 && (q === '"' || q === "'") && value.endsWith(q)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    out.push({ key: m[1] ?? "", value, line: idx + 1 });
  });
  return out;
}

export function checkEnvTemplate(refs: readonly VarRef[], templateText: string, secretNames: ReadonlySet<string>): Finding[] {
  const out: Finding[] = [];
  const entries = parseEnvLines(templateText);
  const seen = new Map<string, number>();
  for (const e of entries) {
    const first = seen.get(e.key);
    if (first !== undefined) out.push(finding("duplicate", e.key, `${e.key} appears twice (lines ${first} and ${e.line}).`));
    else seen.set(e.key, e.line);
    const devPassword = e.value.endsWith("_dev_password");
    if ((secretNames.has(e.key) && e.value !== "" && e.value !== "CHANGE_ME") || devPassword) {
      out.push(finding("secret_value", e.key, `${e.key} must be empty or CHANGE_ME in a template (the owner supplies it).`));
    }
    if (PUBLIC_VALUES.includes(e.key) && e.value === "") out.push(finding("public_value_missing", e.key, `${e.key} is a public value and must be filled.`));
  }
  const referenced = new Set(refs.map((r) => r.name));
  for (const r of refs) {
    if (r.required && !seen.has(r.name)) out.push(finding("missing", r.name, `${r.name} is required by the compose files but not in the template.`));
  }
  for (const key of seen.keys()) {
    if (!referenced.has(key)) out.push(finding("unused", key, `${key} is never referenced by the compose files.`, "warning"));
  }
  return out;
}

export type ServiceEnv = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * `infra/nats/nats.prod.conf` expands `$NATS_PASSWORD` unquoted and parses it as a value, so it must start with a
 * letter and be alphanumeric (≥ 16 chars); `infra/compose/vijor.sh` enforces the same expression at run time.
 */
export const NATS_PASSWORD_FORMAT = /^[A-Za-z][A-Za-z0-9]{15,}$/;

/** Empty or a placeholder (`CHANGE_ME`, `change-me…`): not filled yet, so its format is not checked. */
function isUnfilled(value: string): boolean {
  return value === "" || /^change[-_]?me/i.test(value);
}

/**
 * Critique B4: the boot refusals of the services, mirrored. `keycloak_admin_simulated` applies to staging and prod
 * (clientes refuses KEYCLOAK_ADMIN_MODE=simulated whenever ENV_NAME is not dev/test; absent = default `real`), and so
 * does `nats_password_format` (a filled NATS_PASSWORD that nats.prod.conf cannot parse; reported once, on `nats`
 * when that component carries it); every other rule is prod only.
 */
export function checkProdBootPolicy(envs: ServiceEnv, env: "staging" | "prod"): Finding[] {
  const out: Finding[] = [];
  const natsCarriers = Object.keys(envs).filter((name) => {
    const v = envs[name]?.["NATS_PASSWORD"];
    return v !== undefined && !isUnfilled(v) && !NATS_PASSWORD_FORMAT.test(v);
  });
  if (natsCarriers.length > 0) {
    const at = natsCarriers.includes("nats") ? "nats" : (natsCarriers[0] ?? "");
    out.push(finding("nats_password_format", at, "NATS_PASSWORD must start with a letter and be alphanumeric, at least 16 characters (nats.prod.conf parses it unquoted; e.g. n$(openssl rand -hex 32)) (S4)."));
  }
  const clientes = envs["clientes"];
  const kcMode = clientes?.["KEYCLOAK_ADMIN_MODE"];
  if (kcMode !== undefined && kcMode !== "real") {
    out.push(finding("keycloak_admin_simulated", "clientes", `clientes refuses KEYCLOAK_ADMIN_MODE=${kcMode || "(empty)"} outside dev/test: set KEYCLOAK_ADMIN_MODE=real.`));
  }
  const integ = envs["integraciones"];
  if (integ && integ["NETOPS_MODE"] === "real" && (!integ["NETOPS_API_URL"] || !integ["NETOPS_API_TOKEN"])) {
    out.push(finding("netops_real_incomplete", "integraciones", "integraciones refuses NETOPS_MODE=real without NETOPS_API_URL and NETOPS_API_TOKEN (S12)."));
  }
  if (env !== "prod") return out;
  const notif = envs["notificaciones"];
  if (notif && (notif["WHATSAPP_MODE"] !== "real" || notif["EMAIL_MODE"] !== "real")) {
    out.push(finding("notif_simulated", "notificaciones", "notificaciones refuses simulated WhatsApp/e-mail with ENV_NAME=prod: set WHATSAPP_MODE=real and EMAIL_MODE=real (S9, S10)."));
  }
  const ventas = envs["ventas"];
  if (ventas && !ventas["TURNSTILE_SECRET"]) {
    out.push(finding("ventas_turnstile", "ventas", "ventas refuses to boot without TURNSTILE_SECRET outside dev/test (S17)."));
  }
  const fact = envs["facturacion"];
  if (fact && fact["BILLING_ENABLED"] === "true" && (fact["PAYMENTS_MODE"] !== "real" || fact["PAC_MODE"] !== "real")) {
    out.push(finding("billing_simulated", "facturacion", "facturacion refuses BILLING_ENABLED=true with simulated payments or PAC in prod."));
  }
  // Phase 8 (D15): integraciones runs in prod from its first deploy; simulated boots with a warning, sends nothing to
  // NetOps and keeps every NetOps-backed content-flag lock closed.
  if (integ && integ["NETOPS_MODE"] !== "real") {
    out.push(finding("netops_simulated", "integraciones", "integraciones runs with NETOPS_MODE=simulated in prod: nothing is sent to Vijor NetOps and the NetOps-backed content flags stay locked until it is real.", "warning"));
  }
  return out;
}
