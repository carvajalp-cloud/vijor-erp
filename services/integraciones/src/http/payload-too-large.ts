import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";

interface BodyParserError {
  type?: unknown;
  status?: unknown;
  statusCode?: unknown;
}
interface ErrReq {
  originalUrl?: string;
}
interface ErrRes {
  headersSent?: boolean;
  status(code: number): ErrRes;
  type(t: string): ErrRes;
  send(body: unknown): unknown;
}
type ErrorMiddleware = (err: unknown, req: ErrReq, res: ErrRes, next: (err?: unknown) => void) => void;

/** True for the body-parser error of a body above the JSON limit (`type: "entity.too.large"`, status 413). */
export function isPayloadTooLarge(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false;
  const e = err as BodyParserError;
  return e.type === "entity.too.large" || e.status === 413 || e.statusCode === 413;
}

/** Express error middleware: a too-large body answers 413 problem+json (nothing reached a controller, nothing stored). */
export const payloadTooLargeMiddleware: ErrorMiddleware = (err, req, res, next) => {
  if (!isPayloadTooLarge(err) || res.headersSent) {
    next(err);
    return;
  }
  res
    .status(413)
    .type("application/problem+json")
    .send({ type: "about:blank", title: "Payload Too Large", status: 413, detail: "El cuerpo supera el límite permitido", ...(req.originalUrl ? { instance: req.originalUrl } : {}) });
};

/**
 * CONTRACT §3.1: a NetOps webhook body above the JSON limit is refused with 413. The body parser rejects it before
 * routing and the kit's `ProblemDetailsFilter` maps any non-HttpException to 500, so integraciones mounts this error
 * middleware in `onModuleInit`: Nest has already registered the body parser and the routes then, and installs its own
 * error handler (the kit filter) only after the init hooks, so this one runs first and passes every other error on.
 */
@Injectable()
export class PayloadTooLargeHandler implements OnModuleInit {
  constructor(@Inject(HttpAdapterHost) private readonly host: HttpAdapterHost) {}

  onModuleInit(): void {
    const instance = this.host.httpAdapter?.getInstance<{ use?: (fn: ErrorMiddleware) => unknown } | undefined>();
    instance?.use?.(payloadTooLargeMiddleware);
  }
}
