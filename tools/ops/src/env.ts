/**
 * Environment of the `ops` CLI and daemon (CONTRACT §9.2). Zod schema; error messages name the variable and the
 * rule only — never the value (secrets: SAS URL, connection string, PGPASSWORD, S3 keys, client secrets).
 */
import { z } from "zod";

import { registerSecret } from "./adapters/exec.js";

export const DEFAULT_DATABASES = [
  "vijor_catalogo",
  "vijor_ventas",
  "vijor_clientes",
  "vijor_mesa",
  "vijor_integraciones",
  "vijor_notificaciones",
  "vijor_facturacion",
  "vijor_contabilidad",
  "vijor_mercadeo",
  "vijor_reportes",
  "keycloak",
] as const;

export const DEFAULT_BUCKETS = ["contratos", "facturas", "reportes", "fotos", "firmas", "respaldos"] as const;

/** Variables whose values are secrets: registered with the exec wrapper (redacted from any error text). */
export const SECRET_ENV_VARS = [
  "AZURE_BLOB_SAS_URL",
  "AZURE_BLOB_CONNECTION_STRING",
  "PGPASSWORD",
  "S3_SECRET_KEY",
  "VIJOR_OPS_SECRET",
  "KEYCLOAK_ADMIN_PASSWORD",
] as const;

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,62}$/;
const RECIPIENT = /^age1[0-9a-z]{58}$/;

const csv = (def: readonly string[]) =>
  z
    .string()
    .optional()
    .transform((s) => (s === undefined ? [...def] : s.split(",").map((x) => x.trim()).filter(Boolean)));

const int = (def: number, min: number, max: number) => z.coerce.number().int().min(min).max(max).default(def);

const bool = (def: boolean) =>
  z
    .enum(["true", "false", "1", "0", "yes", "no"])
    .optional()
    .transform((v) => (v === undefined ? def : v === "true" || v === "1" || v === "yes"));

export const opsEnvSchema = z
  .object({
    BACKUP_ENV: z.enum(["dev", "rehearsal", "staging", "prod"]),
    BACKUP_TARGET: z.enum(["local", "azure"]).default("local"),
    BACKUP_LOCAL_DIR: z.string().min(1).default("/backups"),
    AZURE_BLOB_SAS_URL: z.string().url().optional(),
    AZURE_BLOB_CONNECTION_STRING: z.string().min(10).optional(),
    AZURE_BLOB_CONTAINER: z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/)
      .default("vijor-backups"),
    BACKUP_AGE_RECIPIENTS: z
      .string()
      .optional()
      .transform((s) => (s === undefined ? [] : s.split(",").map((x) => x.trim()).filter(Boolean)))
      .refine((list) => list.every((r) => RECIPIENT.test(r)), { message: "every recipient must be an age1… public key" }),
    BACKUP_AGE_IDENTITY_FILE: z.string().min(1).default("/run/secrets/backup_age_identity"),
    PGHOST: z.string().min(1).default("postgres"),
    PGPORT: int(5432, 1, 65535),
    PGUSER: z.string().min(1).default("vijor_admin"),
    PGPASSWORD: z.string().optional(),
    PG_DATABASES: csv(DEFAULT_DATABASES).refine((l) => l.length > 0 && l.every((d) => IDENT.test(d)), {
      message: "comma-separated database names ([a-z_][a-z0-9_]*)",
    }),
    S3_ENDPOINT: z.string().url().default("http://garage:3900"),
    S3_REGION: z.string().min(1).default("garage"),
    S3_ACCESS_KEY: z.string().optional(),
    S3_SECRET_KEY: z.string().optional(),
    S3_BUCKETS: csv(DEFAULT_BUCKETS).refine((l) => l.every((b) => BUCKET.test(b)), { message: "comma-separated bucket names" }),
    KEYCLOAK_URL: z.string().url().default("http://keycloak:8080"),
    KEYCLOAK_REALM: z.string().regex(/^[a-zA-Z0-9_-]+$/).default("vijor"),
    VIJOR_OPS_CLIENT_ID: z.string().min(1).default("vijor-ops"),
    VIJOR_OPS_SECRET: z.string().optional(),
    KEYCLOAK_ADMIN: z.string().optional(),
    KEYCLOAK_ADMIN_PASSWORD: z.string().optional(),
    BACKUP_HOUR_PA: int(2, 0, 23),
    BACKUP_DRILL_DAY: int(1, 1, 28),
    BACKUP_DRILL_HOUR_PA: int(4, 0, 23),
    BACKUP_RETENTION_DAILY: int(7, 0, 366),
    BACKUP_RETENTION_WEEKLY: int(4, 0, 520),
    BACKUP_RETENTION_MONTHLY: int(12, 0, 600),
    BACKUP_RETENTION_YEARLY: int(5, 0, 100),
    BACKUP_MIN_FREE_FACTOR: z.coerce.number().positive().max(100).default(2.2),
    OPS_CLOCK: z
      .string()
      .regex(/^[0-9T:.\-+Z]+,[0-9]+(?:\.[0-9]+)?$/, { message: "format <iso start>,<speed>" })
      .optional(),
    BACKUP_DRILL_ENABLED: bool(true),
    OPS_METRICS_PORT: int(9105, 1, 65535),
    OPS_WORK_DIR: z.string().min(1).default("/work"),
    GIT_SHA: z.string().min(1).default("unknown"),
  })
  .superRefine((e, ctx) => {
    if (e.BACKUP_TARGET === "azure") {
      const n = (e.AZURE_BLOB_SAS_URL ? 1 : 0) + (e.AZURE_BLOB_CONNECTION_STRING ? 1 : 0);
      if (n !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["AZURE_BLOB_SAS_URL"],
          message: "BACKUP_TARGET=azure needs exactly one of AZURE_BLOB_SAS_URL or AZURE_BLOB_CONNECTION_STRING",
        });
      }
    }
    if (e.OPS_CLOCK !== undefined && (e.BACKUP_ENV === "staging" || e.BACKUP_ENV === "prod")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["OPS_CLOCK"], message: "refused when BACKUP_ENV is staging or prod" });
    }
  });

export type OpsEnv = z.infer<typeof opsEnvSchema>;

export type EnvResult = { ok: true; env: OpsEnv } | { ok: false; errors: string[] };

/** Message per issue without the received value (enum/literal messages of Zod echo the input). */
function issueText(issue: z.ZodIssue): string {
  const path = issue.path.join(".") || "(env)";
  switch (issue.code) {
    case z.ZodIssueCode.invalid_enum_value:
      return `${path}: must be one of ${issue.options.join(" | ")}`;
    case z.ZodIssueCode.invalid_type:
      return issue.received === "undefined" ? `${path}: required` : `${path}: invalid type`;
    case z.ZodIssueCode.invalid_string:
      return `${path}: invalid format`;
    case z.ZodIssueCode.too_small:
    case z.ZodIssueCode.too_big:
      return `${path}: out of range`;
    case z.ZodIssueCode.custom:
      return `${path}: ${issue.message}`;
    default:
      return `${path}: invalid`;
  }
}

/** Empty strings count as unset (compose passes `VAR=` for unset template keys). */
export function cleanEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) if (v !== undefined && v !== "") out[k] = v;
  return out;
}

export function loadOpsEnv(source: NodeJS.ProcessEnv = process.env): EnvResult {
  const clean = cleanEnv(source);
  for (const name of SECRET_ENV_VARS) {
    const v = clean[name];
    if (v) registerSecret(v);
  }
  const parsed = opsEnvSchema.safeParse(clean);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map(issueText) };
  return { ok: true, env: parsed.data };
}

/** Recipients are required for anything that writes a set. */
export function requireRecipients(env: OpsEnv): string | null {
  return env.BACKUP_AGE_RECIPIENTS.length > 0 ? null : "BACKUP_AGE_RECIPIENTS: required for backups (age1… public keys)";
}

/** `OPS_CLOCK` = `<iso start>,<speed>` → now() = start + elapsed real time × speed (dev/rehearsal only). */
export function parseOpsClock(value: string, realNow: () => number = Date.now): () => Date {
  const [iso, speedText] = value.split(",");
  const start = Date.parse(iso ?? "");
  const speed = Number(speedText);
  if (!Number.isFinite(start) || !Number.isFinite(speed) || speed <= 0) throw new Error("OPS_CLOCK: format <iso start>,<speed>");
  const t0 = realNow();
  return () => new Date(start + (realNow() - t0) * speed);
}
