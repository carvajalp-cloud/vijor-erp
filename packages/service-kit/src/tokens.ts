/** DI tokens. Always inject with `@Inject(TOKEN)` — esbuild (vitest) does not emit decorator metadata. */
export const ENV = Symbol("vijor.env");
export const LOGGER = Symbol("vijor.logger");
export const DB = Symbol("vijor.db");
export const PG_POOL = Symbol("vijor.pgPool");
export const NATS = Symbol("vijor.nats");
export const OUTBOX = Symbol("vijor.outbox");
export const EVENT_BUS = Symbol("vijor.eventBus");
