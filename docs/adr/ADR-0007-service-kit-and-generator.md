# ADR-0007 — `packages/service-kit` and the service generator (addition to the brief)

Status: proposed · Date: 2026-11-06

## Context
The brief lists four shared packages (`events`, `ui`, `config`, `sdk`) and "a NestJS service template" in Phase 0. Ten services that each hand-roll configuration, health, auth, telemetry, outbox/inbox and audit will drift within weeks, and a one-person team cannot keep ten copies aligned.

## Decision
Add **`packages/service-kit`** — a NestJS library every service imports — providing:
- `loadEnv(schema)` — Zod-validated environment, fails fast at boot, never logs secrets.
- `DatabaseModule` — Drizzle connection for the service's own database, migrator with advisory lock, `outbox`/`inbox`/`webhook_inbox`/`audit_log` schema and helpers.
- `EventsModule` — JetStream client, stream/consumer declaration, **outbox relay**, **idempotent consumer base class** (`@EventHandler('ventas.contrato.firmado.v1')`), dead-letter + alert.
- `AuthModule` — Keycloak JWT guard, `@Roles()`, `@CurrentUser()`, customer scoping helper.
- `TelemetryModule` — OpenTelemetry SDK (traces, metrics, logs via pino) with `correlationId` propagation from events into spans.
- `HealthModule`, `AuditInterceptor` (who did what, before/after), `ZodValidationPipe`, problem-details filter, throttling defaults.
- `JobsModule` — BullMQ queues and repeatable jobs with the service name as prefix.

And **`tools/gen-service`** (`pnpm gen:service <name>`): scaffolds `services/<name>` with the module layout `src/{domain,application,infrastructure,http,events}`, Dockerfile (multi-stage, non-root, healthcheck), `.env.example`, `README.md`, Vitest + Supertest smoke tests, drizzle config, a first migration creating the kit tables, and the Caddy/compose snippets to paste.

## Consequences
- A new module is a generated skeleton plus its domain; cross-cutting concerns are fixed once and tested once (`service-kit` has its own test suite including duplicate-delivery and outbox-crash scenarios).
- `service-kit` becomes a dependency every service shares — changes to it are reviewed as platform changes and released with a changelog; services pin its version through the workspace.
