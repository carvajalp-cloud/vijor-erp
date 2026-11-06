import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus } from "@nestjs/common";
import type { Request, Response } from "express";
import { ZodError } from "zod";

import type { Logger } from "../logger.js";

/** RFC 9457 problem details for every error (ADR-0006). Pure mapping is exported for tests. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  errors?: unknown;
}

export function toProblem(err: unknown, instance?: string): Problem {
  if (err instanceof ZodError) {
    return {
      type: "about:blank",
      title: "Bad Request",
      status: 400,
      detail: "validation failed",
      errors: err.issues.map((i) => ({ path: i.path.join("."), message: i.message, code: i.code })),
      ...(instance ? { instance } : {}),
    };
  }
  if (err instanceof HttpException) {
    const status = err.getStatus();
    const body = err.getResponse();
    const fromBody = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const message = fromBody["message"];
    const detail = typeof body === "string" ? body : typeof message === "string" ? message : err.message;
    return {
      type: "about:blank",
      title: HttpStatus[status] ?? "Error",
      status,
      detail,
      ...(fromBody["errors"] !== undefined ? { errors: fromBody["errors"] } : {}),
      ...(instance ? { instance } : {}),
    };
  }
  return { type: "about:blank", title: "Internal Server Error", status: 500, ...(instance ? { instance } : {}) };
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly log: Logger) {}

  catch(err: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const problem = toProblem(err, req.originalUrl);
    if (problem.status >= 500) this.log.error({ err, url: req.originalUrl }, "unhandled error");
    res.status(problem.status).type("application/problem+json").send(problem);
  }
}
