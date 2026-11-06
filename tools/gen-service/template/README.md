# services/__NAME__

__TITLE__ module. Generated from `tools/gen-service/template` (ADR-0007): health, auth, audit, outbox/inbox events and migrations come from `@vijor/service-kit`; only the business lives here.

## Layout
`src/domain` pure rules (tested) → `src/application` use cases → `src/infrastructure` Drizzle/clients → `src/http` controllers + Zod DTOs → `src/events` consumers.

## API (`/api/v1`)
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/ping` | public | smoke endpoint — replace with real routes |

## Events
Publishes: (declare in `packages/events/src/__NAME__.ts`). Consumes: (register in `src/events/*.consumer.ts` via `EventBus.subscribe`).

## Run
```
cp .env.example .env
pnpm --filter @vijor/__NAME__ db:generate
pnpm --filter @vijor/__NAME__ dev
pnpm --filter @vijor/__NAME__ test
```
