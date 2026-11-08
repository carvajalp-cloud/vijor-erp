import { z } from "zod";

const bool = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

/** `.env.example` files ship empty values (`SMTP_URL=`); an empty string means "not set". */
export const optionalString = () => z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).optional());
export const optionalUrl = () => z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional());

/** Variables every service has. Fails fast at boot; never logs values. */
export const baseEnvSchema = z.object({
  SERVICE_NAME: z.string().min(1),
  ENV_NAME: z.enum(["dev", "test", "staging", "prod"]).default("dev"),
  TENANT_ID: z.string().min(1).default("vijor"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().startsWith("postgres"),
  NATS_URL: z.string().min(1).default("nats://localhost:4222"),
  REDIS_URL: optionalString(),
  KEYCLOAK_ISSUER: optionalUrl(),
  KEYCLOAK_JWKS_URL: optionalUrl(),
  /** Only honoured when ENV_NAME is dev or test: every request is an `admin` dev user. */
  AUTH_DISABLED: bool,
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalUrl(),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),
  /** Phase 7: Prometheus text at GET /metrics (outside /api). */
  METRICS_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Phase 7 (D25): portal endpoints refuse portal tokens whose `acr` is not "mfa". Same variable as the portal's. */
  PORTAL_MFA_ENFORCED: bool,
  /** Phase 7 (D29): NATS credentials; both or none. */
  NATS_USER: optionalString(),
  NATS_PASSWORD: optionalString(),
});
export type BaseEnv = z.infer<typeof baseEnvSchema>;

let cached: BaseEnv | undefined;

/**
 * Parses `process.env` once. A service passes its own extra shape:
 *   const env = loadEnv({ SOME_KEY: z.string() })
 */
export function loadEnv<T extends z.ZodRawShape = Record<string, never>>(extra?: T): BaseEnv & z.infer<z.ZodObject<T>> {
  const schema = extra ? baseEnvSchema.extend(extra) : baseEnvSchema;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Environment validation failed — ${issues}`);
  }
  const env = parsed.data as BaseEnv & z.infer<z.ZodObject<T>>;
  if (env.AUTH_DISABLED && env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") {
    throw new Error("AUTH_DISABLED is only allowed in dev or test");
  }
  if (!env.AUTH_DISABLED && (!env.KEYCLOAK_ISSUER || !env.KEYCLOAK_JWKS_URL)) {
    throw new Error("KEYCLOAK_ISSUER and KEYCLOAK_JWKS_URL are required unless AUTH_DISABLED=true (dev/test only)");
  }
  if (!!env.NATS_USER !== !!env.NATS_PASSWORD) throw new Error("NATS_USER and NATS_PASSWORD go together");
  cached = env;
  return env;
}

export function currentEnv(): BaseEnv {
  if (!cached) return loadEnv();
  return cached;
}
