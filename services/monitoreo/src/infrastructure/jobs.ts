import type { Logger } from "@vijor/service-kit";

/** Fire-and-forget BullMQ call (C6): never awaited inside a transaction or at boot; a slow or absent Redis only logs. */
export function safely(log: Logger, what: string, call: () => Promise<void>): void {
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("redis timeout")), 2_000).unref();
  });
  void Promise.race([call(), timeout]).catch((err: unknown) =>
    log.warn({ err, what }, "job call not confirmed; the in-process loops cover it"),
  );
}
