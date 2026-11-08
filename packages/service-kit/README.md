# @vijor/service-kit

Everything a NestJS module needs that is not its business (ADR-0007). A service imports `ServiceKitModule.forRoot({ env, schema, migrationsFolder })` and starts with `bootstrapService(...)`; it gets:

| Piece | What it does |
|---|---|
| `loadEnv()` | Zod-validated environment (`SERVICE_NAME`, `DATABASE_URL`, `NATS_URL`, `KEYCLOAK_*`, …). Fails at boot, never logs values. `AUTH_DISABLED=true` only in `dev`/`test`. |
| `createDatabase` / `runMigrations` | Drizzle on `pg.Pool`; migrations from the service's `drizzle/` folder under an advisory lock (safe with replicas). |
| `outbox`, `inbox`, `webhookInbox`, `auditLog` | The four tables every service has (ADR-0004); re-export them from the service schema so drizzle-kit migrates them. |
| `OutboxWriter.enqueue(tx, Event, payload)` | Validates the envelope against `@vijor/events` and writes it **inside the caller's transaction**. |
| `OutboxRelay` | Publishes pending outbox rows to JetStream every 500 ms (`FOR UPDATE SKIP LOCKED`, `Nats-Msg-Id` = event id). `tick()` is public for tests/demos. |
| `EventBus.subscribe(Event, handler)` | Durable pull consumer `<service>-on-<module>`; the event id is claimed in `inbox` in the same transaction as the handler's writes (idempotent); 10 deliveries → `dlq.<service>`. |
| `JwtAuthGuard`, `RolesGuard`, `@Public()`, `@Roles()`, `@CurrentUser()` | Keycloak JWT (JWKS, issuer check) → `AuthUser { sub, roles, accountId }`. `admin` always passes. |
| `ZodValidationPipe`, `ProblemDetailsFilter` | Every input validated; every error is RFC 9457 `application/problem+json`. |
| `AuditInterceptor` | Every `POST/PUT/PATCH/DELETE` leaves an `audit_log` row (who, what, when, from where). |
| `HealthController` | `GET /health/live`, `GET /health/ready` (database + NATS) outside `/api`, no auth. |
| `startTelemetry(env)` | OpenTelemetry traces (auto-instrumentation) to `OTEL_EXPORTER_OTLP_ENDPOINT`; no-op when unset. |
| `bootstrapService` | `/api/v1` prefix + URI versioning, OpenAPI at `/api/v1/openapi.json` and `/api/v1/docs`, graceful shutdown, consumers started after `listen`. |

DI tokens (`ENV`, `LOGGER`, `DB`, `PG_POOL`, `NATS`, `OUTBOX`, `EVENT_BUS`) must be injected with `@Inject(TOKEN)` — tests run on esbuild, which emits no decorator metadata.

## Phase 5: portal identity, access log, redaction (ADR-0013, CONTRACT §4)

| Piece | What it does |
|---|---|
| `AuthUser.clientId`, `AuthUser.viaToken` | `clientId` = the token's `azp` (erp, portal, tecnico…); `viaToken` is true only for a verified bearer token. |
| `DEV_USER_HEADER` (`x-vijor-dev-user`), `parseDevUser`, `encodeDevUser` | With `AUTH_DISABLED=true` (dev/test only) the header — base64url JSON `{ sub, name?, email?, roles, accountId?, clientId? }`, strict — replaces the dev admin; invalid → 401 `invalid dev user`. Ignored when auth is enabled. Demos and integration tests act as a customer with it. |
| `JWKS_RESOLVER` | Optional injectable key set for `JwtAuthGuard` (tests sign tokens with a local key pair); services keep the remote JWKS of `KEYCLOAK_JWKS_URL`. |
| `CUSTOMER_ROLE`, `STAFF_ROLES`, `portalAccountOf`, `@PortalAccount()` | The only way a `/portal/*` endpoint gets its account: role `cliente` + `accountId` + **no staff role** + (verified token) `azp portal` / (dev header) `clientId` absent or `portal`; anything else → 403 `solo_clientes` ("Esta sección es solo para clientes"). `@Roles("cliente")` alone is not enough (admin passes every `@Roles`). |
| `@CustomerData({ resource, account, id?, label?, action? })` | Marks a handler whose successful answer touches one account's data. `account`: `param:<name>`, `query:<name>`, `result` (plain-object result's `accountId`; arrays and files record nothing) or `portal`. `action` defaults to `consulta` (`cambio` for POST/PUT/PATCH/DELETE). |
| `AccessRecorder.record(user, input)` | Throttled (one entry per actor+account+resource+id+action per `ACCESS_THROTTLE_MS` = 10 min, ≤ 10 000 keys per process), never throws (`access not recorded` warn). `accessActorOf(user)`: `cliente` only with an account and no staff role, else `staff`; `app` from `clientId`, else `api`. |
| `ACCESS_SINK`, `OutboxAccessSink`, `ServiceKitOptions.accessSink` | Default sink writes `<SERVICE_NAME>.consulta.registrada.v1` to the outbox (no-op for a service without that event, e.g. ventas); reportes passes its own sink (direct insert). `AccessLogInterceptor` is registered after `AuditInterceptor` and is a no-op for handlers without `@CustomerData`. |
| `@AuditRedact(...keys)` | Removes those keys (any depth) from the audit row's `after`; the HTTP answer is untouched (M365 temporary passwords). |
| `KeycloakAdminClient.ensureCustomerUser`, `.setPassword` | `ensureCustomerUser` = `ensureUser` with role `cliente` + attribute `accountId`, but an existing user with a staff role (`refused: "staff_role"`) or of another account (`refused: "other_account"`) is left untouched. `setPassword` resets a password (dev portal fixture); non-temporary also clears `UPDATE_PASSWORD`. |
| Logger redaction | pino censors `password`, `temporaryPassword`, `clientSecret`, `client_secret`, `secret`, `token` (one level deep and top level), `req.headers.authorization` and `req.headers["x-vijor-dev-user"]` as `[Redacted]`. |

## Phase 7: metrics, portal MFA, NATS credentials (CONTRACT §4)

| Piece | What it does |
|---|---|
| `METRICS_ENABLED` (default `true`) | `GET /metrics` — Prometheus text 0.0.4, outside `/api` (`/api/v1/metrics` is 404), `@Public()`, never routed by the edge (D11). `false` → no controller (404); the registry still exists. |
| `MetricsRegistry` (exported by the kit module) | `register({ name, help, type, collect })` — name `/^vijor_[a-z0-9_]+$/`, duplicates throw; `counter(name, help)` → increment function (same counter when asked twice); `render()` collects each metric with a 2-s timeout, omits a failing one and counts it in `vijor_metrics_collect_errors_total{metric}`. Services register their gauges in `onModuleInit`. |
| `renderPrometheus(series)` | Pure text-format renderer (HELP/TYPE always, label escaping, `NaN`/`+Inf`/`-Inf`, stable order). |
| Built-ins (`BuiltinMetrics`, `registerBuiltinMetrics`) | `vijor_service_info{service,env,version}` (version = `VIJOR_VERSION`, else `GIT_SHA`, else `dev`), `vijor_db_up`, `vijor_nats_up`, `vijor_outbox_pending`, `vijor_outbox_oldest_pending_age_seconds`, `vijor_outbox_stuck` (attempts ≥ 5), `vijor_webhook_inbox_unprocessed` (> 5 min and < 7 days old), `vijor_events_handled_total{durable,outcome}` (`ok`/`retry`/`dead_letter`, from `EventBus`), process RSS / heap used / heap limit, event-loop lag p99 (reset each scrape), start time, CPU seconds. SQL runs on the service's own database. |
| `AuthUser.acr`, `PORTAL_MFA_ACR` (`"mfa"`) | `toUser` copies the token's `acr` claim; the dev header may carry `acr` (≤ 16 chars). |
| `portalAccountOf(user, { mfaEnforced })`, `PORTAL_MFA_ENFORCED` (default `false`) | After the `solo_clientes` checks, an enforced call refuses a user whose `acr` is not `mfa`: 403 `mfa_requerido` ("Necesitas entrar con verificación en dos pasos."). `@PortalAccount()` passes `currentEnv().PORTAL_MFA_ENFORCED` — set it to the same value as the portal's. |
| `NATS_USER`, `NATS_PASSWORD` | Optional (staging/prod); both or none (`loadEnv` refuses one alone); passed to `connectNats(url, name, log, { user, pass })`, never logged. |

## Tests
`pnpm --filter @vijor/service-kit test` — pure parts (envelope builder, problem mapping, Zod pipe, env rules, logger and audit redaction), the portal rules and the dev header (`auth/portal.test.ts`), the real JWT path with a local key pair (`auth/jwt.real.test.ts`), the access log (`access/access-log.test.ts`) and the Keycloak admin client against a scripted fetch. The end-to-end behaviour (migrations, outbox → JetStream, health, auth, audit) is proven by `services/catalogo/test/catalogo.int.test.ts` against the dev stack.

Phase 7: `metrics/metrics.test.ts` (renderer T-MET1–7, registry timeouts and collect errors, built-ins with a scripted database, env rules), the MFA rows T-PA1–6 in `auth/portal.test.ts` / `auth/jwt.real.test.ts`, and `metrics/metrics.int.test.ts`, which creates a throwaway database `vijor_p7_kit_<stamp>` with the Postgres admin role (`PG_ADMIN_USER` / `PG_ADMIN_PASSWORD` from the environment or the root `.env`; `PG_HOST`/`PG_PORT` default `localhost:5432`), commits outbox and webhook rows, boots a Nest app with the kit's metrics pieces and drops the database afterwards — never a live service database.
