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

## Tests
`pnpm --filter @vijor/service-kit test` — pure parts (envelope builder, problem mapping, Zod pipe, env rules). The end-to-end behaviour (migrations, outbox → JetStream, health, auth, audit) is proven by `services/catalogo/test/catalogo.int.test.ts` against the dev stack.
