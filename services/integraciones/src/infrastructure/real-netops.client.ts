import type { NetopsCustomer } from "../domain/customer.js";
import { controlsReportData } from "../domain/webhook.js";

import type { ControlsPollResult, NetopsClient, PushResult } from "./netops.client.js";

/** Short, secret-free error text (never the token, never the response body beyond 200 chars). */
function errorText(err: unknown): string {
  const e = err as { name?: unknown; message?: unknown; cause?: { code?: unknown } } | null;
  const code = typeof e?.cause?.code === "string" ? ` (${e.cause.code})` : "";
  const msg = typeof e?.message === "string" ? e.message : String(err);
  return `${msg}${code}`.slice(0, 200);
}

function isTimeout(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/**
 * The NetOps integration API over `fetch` (D17: no new dependency): Bearer token, `Idempotency-Key` = snapshot
 * hash, timeout `NETOPS_HTTP_TIMEOUT_MS`. Every failure becomes a `PushResult` the push loop classifies (§6.5).
 */
export class RealNetopsClient implements NetopsClient {
  readonly mode = "real" as const;
  private readonly base: string;

  constructor(private readonly opts: { baseUrl: string; token: string; timeoutMs: number; fetchImpl?: typeof fetch }) {
    this.base = opts.baseUrl.replace(/\/+$/, "");
  }

  private get fetch(): typeof fetch {
    return this.opts.fetchImpl ?? fetch;
  }

  async putCustomer(customer: NetopsCustomer, idempotencyKey: string): Promise<PushResult> {
    const url = `${this.base}/api/v1/integrations/customers/${encodeURIComponent(customer.externalId)}`;
    try {
      const res = await this.fetch(url, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${this.opts.token}`,
          "idempotency-key": idempotencyKey,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(customer),
        signal: AbortSignal.timeout(this.opts.timeoutMs),
        redirect: "manual",
      });
      const text = await res.text().catch(() => "");
      if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status };
      return { ok: false, status: res.status, error: `HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}` };
    } catch (err) {
      return { ok: false, status: isTimeout(err) ? "timeout" : "red", error: errorText(err) };
    }
  }

  async getControls(): Promise<ControlsPollResult> {
    try {
      const res = await this.fetch(`${this.base}/api/v1/integrations/controls`, {
        method: "GET",
        headers: { authorization: `Bearer ${this.opts.token}`, accept: "application/json" },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
        redirect: "manual",
      });
      if (res.status < 200 || res.status >= 300) return { ok: false, error: `HTTP ${res.status}` };
      const parsed = controlsReportData.safeParse(await res.json());
      if (!parsed.success) return { ok: false, error: "respuesta de controles inválida" };
      return { ok: true, report: parsed.data };
    } catch (err) {
      return { ok: false, error: isTimeout(err) ? "timeout" : errorText(err) };
    }
  }
}
