import type { CommandOutcome } from "../application/client-commands.service.js";

/** The part of the express response a ledger replay needs (typed structurally: mesa has no `@types/express`). */
export interface ReplyHeaders {
  status(code: number): unknown;
  setHeader(name: string, value: string | number): unknown;
}

/** The request of a raw photo upload: its headers and its body stream. */
export interface RawRequest extends AsyncIterable<Buffer | string> {
  headers: Record<string, string | string[] | undefined>;
}

/** N3: a replay answers the stored status and body with `Idempotent-Replayed: true`. */
export function respond<T>(res: ReplyHeaders, outcome: CommandOutcome<T>): unknown {
  if (outcome.replayed) {
    res.status(outcome.statusCode);
    res.setHeader("Idempotent-Replayed", "true");
  }
  return outcome.body;
}

/** First value of a header. */
export function header(req: RawRequest, name: string): string | undefined {
  const v = req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}
