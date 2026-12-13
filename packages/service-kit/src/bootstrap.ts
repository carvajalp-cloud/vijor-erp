import { type INestApplication, type Type, VersioningType } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { NatsConnection } from "nats";

import type { BaseEnv } from "./env.js";
import { EventBus } from "./events/consumer.js";
import { ProblemDetailsFilter } from "./http/problem.filter.js";
import { type Logger, PinoNestLogger } from "./logger.js";
import { LOGGER, NATS } from "./tokens.js";

export interface BootstrapOptions {
  module: Type<unknown>;
  env: BaseEnv;
  openapi: { title: string; description: string };
  /** Skip `listen` (tests build the app and drive it with Supertest). */
  listen?: boolean;
  /** Express "trust proxy" (e.g. "loopback, linklocal, uniquelocal"); unset keeps Express' default (no proxy trusted). */
  trustProxy?: boolean | number | string | undefined;
  /** JSON body limit (Express default 100kb); the raw body for HMAC checks is kept. */
  jsonLimit?: string | undefined;
}

/**
 * The one way a service starts (ADR-0006/0007): /api/v1 prefix + URI versioning,
 * problem-details errors, OpenAPI at /api/v1/openapi.json (+ /api/v1/docs),
 * graceful shutdown, and the event consumers started only once the app listens.
 */
export async function bootstrapService(opts: BootstrapOptions): Promise<INestApplication> {
  // rawBody: webhooks (WhatsApp, gateway, PAC) verify HMAC signatures over the exact bytes received
  const app = await NestFactory.create(opts.module, { bufferLogs: true, rawBody: true });
  if (opts.trustProxy !== undefined) {
    (app.getHttpAdapter().getInstance() as { set(setting: string, value: unknown): void }).set("trust proxy", opts.trustProxy);
  }
  if (opts.jsonLimit) (app as unknown as { useBodyParser(type: string, options: { limit: string }): void }).useBodyParser("json", { limit: opts.jsonLimit });
  const log = app.get<Logger>(LOGGER);
  app.useLogger(new PinoNestLogger(log));
  app.setGlobalPrefix("api", { exclude: ["health/live", "health/ready", "metrics"] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  app.useGlobalFilters(new ProblemDetailsFilter(log));
  app.enableShutdownHooks();

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle(opts.openapi.title).setDescription(opts.openapi.description).setVersion("1").addBearerAuth().build(),
  );
  SwaggerModule.setup("api/v1/docs", app, document, { jsonDocumentUrl: "api/v1/openapi.json" });

  if (opts.listen === false) {
    await app.init();
    return app;
  }
  await app.listen(opts.env.PORT, "0.0.0.0");
  log.info({ port: opts.env.PORT, env: opts.env.ENV_NAME }, `${opts.env.SERVICE_NAME} listening`);
  await app.get(EventBus).start();

  const shutdown = async (signal: string) => {
    log.info({ signal }, "shutting down");
    await app.close();
    const nc = app.get<NatsConnection>(NATS);
    await nc.drain().catch(() => undefined);
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  return app;
}
