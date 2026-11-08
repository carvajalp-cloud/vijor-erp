import { type DynamicModule, Global, Module, type Type } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { streamNameFor } from "@vijor/events";

import { ACCESS_SINK, AccessLogInterceptor, AccessRecorder, type AccessSink, OutboxAccessSink } from "./access/access-log.js";
import { JwtAuthGuard, RolesGuard } from "./auth/jwt.js";
import { createDatabase, type DatabaseHandle, runMigrations } from "./db/database.js";
import type { BaseEnv } from "./env.js";
import { EventBus } from "./events/consumer.js";
import { connectNats, ensureStream } from "./events/nats.js";
import { OutboxRelay, OutboxWriter } from "./events/outbox.js";
import { HealthController } from "./health/health.controller.js";
import { AuditInterceptor } from "./http/audit.interceptor.js";
import { createLogger, type Logger } from "./logger.js";
import { BuiltinMetrics } from "./metrics/builtin.js";
import { MetricsController } from "./metrics/metrics.controller.js";
import { MetricsRegistry } from "./metrics/metrics.js";
import { DB, ENV, EVENT_BUS, LOGGER, NATS, OUTBOX, PG_POOL } from "./tokens.js";

export interface ServiceKitOptions<TSchema extends Record<string, unknown>> {
  env: BaseEnv;
  /** The service's Drizzle schema (which re-exports the kit tables). */
  schema: TSchema;
  /** Absolute path to the service's `drizzle/` folder. */
  migrationsFolder: string;
  /** Phase 5: where `@CustomerData` accesses go; default `OutboxAccessSink` (`<service>.consulta.registrada`). reportes writes its own table. */
  accessSink?: Type<AccessSink> | undefined;
}

/**
 * Everything a module needs that is not its business (ADR-0007): DB + migrations,
 * NATS + own stream, outbox writer + relay, event bus, auth guards, audit, health, metrics (Phase 7).
 */
@Global()
@Module({})
export class ServiceKitModule {
  static forRoot<TSchema extends Record<string, unknown>>(opts: ServiceKitOptions<TSchema>): DynamicModule {
    const logger = createLogger(opts.env.SERVICE_NAME, opts.env.LOG_LEVEL);
    return {
      module: ServiceKitModule,
      // Phase 7: GET /metrics only when METRICS_ENABLED (404 otherwise); the registry exists either way.
      controllers: opts.env.METRICS_ENABLED ? [HealthController, MetricsController] : [HealthController],
      providers: [
        { provide: ENV, useValue: opts.env },
        { provide: LOGGER, useValue: logger },
        {
          provide: "vijor.dbHandle",
          useFactory: async (log: Logger): Promise<DatabaseHandle<TSchema>> => {
            const handle = createDatabase(opts.env.DATABASE_URL, opts.schema);
            await runMigrations(handle, opts.migrationsFolder, log);
            return handle;
          },
          inject: [LOGGER],
        },
        { provide: DB, useFactory: (h: DatabaseHandle<TSchema>) => h.db, inject: ["vijor.dbHandle"] },
        { provide: PG_POOL, useFactory: (h: DatabaseHandle<TSchema>) => h.pool, inject: ["vijor.dbHandle"] },
        {
          provide: NATS,
          useFactory: async (log: Logger) => {
            const nc = await connectNats(opts.env.NATS_URL, opts.env.SERVICE_NAME, log, { user: opts.env.NATS_USER, pass: opts.env.NATS_PASSWORD });
            const jsm = await nc.jetstreamManager();
            await ensureStream(jsm, streamNameFor(opts.env.SERVICE_NAME), [`${opts.env.SERVICE_NAME}.>`], log);
            await ensureStream(jsm, "VIJOR_DLQ", ["dlq.>"], log);
            return nc;
          },
          inject: [LOGGER],
        },
        OutboxWriter,
        { provide: OUTBOX, useExisting: OutboxWriter },
        OutboxRelay,
        EventBus,
        { provide: EVENT_BUS, useExisting: EventBus },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
        { provide: ACCESS_SINK, useClass: opts.accessSink ?? OutboxAccessSink },
        AccessRecorder,
        { provide: APP_INTERCEPTOR, useClass: AccessLogInterceptor },
        MetricsRegistry,
        BuiltinMetrics,
      ],
      exports: [ENV, LOGGER, DB, PG_POOL, NATS, OUTBOX, EVENT_BUS, OutboxWriter, EventBus, AccessRecorder, ACCESS_SINK, MetricsRegistry],
    };
  }
}
