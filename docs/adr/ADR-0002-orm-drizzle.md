# ADR-0002 — ORM: Drizzle over Prisma

Status: proposed · Date: 2026-11-06

## Context
Each of the ten services owns one Postgres database with its own migrations. The brief allows Prisma or Drizzle and asks for the choice to be justified. The production host is small; ten services run side by side; the operator is one person who must be able to read every query.

## Options
- **Prisma 6** — mature, great DX, schema DSL, generated client. Each service ships a **query-engine binary** (+~40–90 MB per image and per process), needs `prisma generate` in every build, has its own decimal/JSON typing quirks, and reporting queries end up as raw SQL anyway. The previous system (VilmIA) used it and spent real effort on generate steps and `$extends` typing.
- **Drizzle ORM + drizzle-kit** — schema in TypeScript, queries that read like SQL with full typing, no engine binary (uses `pg` directly), migrations generated from the schema diff and committed as SQL, transactions and `numeric` handled plainly, tiny footprint and fast cold start.

## Decision
**Drizzle ORM with `node-postgres` (`pg`), migrations by `drizzle-kit generate` committed under `services/<name>/drizzle/`, applied at service start-up under a Postgres advisory lock** (one service, one database, so the lock is simple and safe). `packages/service-kit` wraps the connection, the migrator and the outbox/inbox tables so every service gets them identically.

## Consequences
- Ten lighter images and processes on a constrained host; no codegen step in builds.
- Queries are explicit SQL-shaped TypeScript — easier to audit (billing, SLA) and to optimise.
- Fewer batteries than Prisma (no nested writes, thinner relations API): use cases write explicit joins/transactions. Accepted — it is also what keeps the data layer honest.
- Money columns are `numeric(12,2)` read as strings; `domain/*` pure functions do arithmetic with a decimal library (`decimal.js`) and are tested at the cent.
