import type { LoggerService } from "@nestjs/common";
import pino, { type Logger } from "pino";

export type { Logger };

/** `destination` is for tests (captures the JSON lines); services log to stdout. */
export function createLogger(service: string, level: string, destination?: pino.DestinationStream): Logger {
  const options: pino.LoggerOptions = {
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        "req.headers.authorization",
        "*.password",
        "*.secret",
        "*.token",
        // Phase 5 (§4.4b): temporary passwords (Keycloak, Microsoft 365), client secrets and the dev identity header
        "*.temporaryPassword",
        "*.clientSecret",
        "*.client_secret",
        'req.headers["x-vijor-dev-user"]',
        "password",
        "temporaryPassword",
        "clientSecret",
        "client_secret",
      ],
      censor: "[Redacted]",
    },
  };
  return destination ? pino(options, destination) : pino(options);
}

/** Nest's LoggerService over pino, so framework logs and app logs share one JSON stream. */
export class PinoNestLogger implements LoggerService {
  constructor(private readonly pino: Logger) {}
  log(message: unknown, context?: string) {
    this.pino.info({ context }, String(message));
  }
  error(message: unknown, trace?: string, context?: string) {
    this.pino.error({ context, trace }, String(message));
  }
  warn(message: unknown, context?: string) {
    this.pino.warn({ context }, String(message));
  }
  debug(message: unknown, context?: string) {
    this.pino.debug({ context }, String(message));
  }
  verbose(message: unknown, context?: string) {
    this.pino.trace({ context }, String(message));
  }
}
