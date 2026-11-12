import type { Database, Logger } from "@vijor/service-kit";
import { sql } from "drizzle-orm";

import type { NetopsCustomer } from "../domain/customer.js";

import * as schema from "./db/index.js";
import type { ControlsPollResult, NetopsClient, PushResult } from "./netops.client.js";

/**
 * `NETOPS_MODE=simulated` (D15): nothing leaves the ERP. In dev/test the "sent" body is kept in
 * `sim_netops_customers` (GET /dev/netops/customers); in staging/prod only `{accountId, hash}` is logged.
 */
export class SimulatedNetopsClient implements NetopsClient {
  readonly mode = "simulated" as const;

  constructor(
    private readonly db: Database<typeof schema>,
    private readonly log: Logger,
    private readonly envName: string,
  ) {}

  async putCustomer(customer: NetopsCustomer, idempotencyKey: string): Promise<PushResult> {
    if (this.envName !== "dev" && this.envName !== "test") {
      this.log.info({ accountId: customer.externalId, hash: idempotencyKey }, "netops (simulado): snapshot no enviado");
      return { ok: true, status: 200 };
    }
    const now = new Date();
    await this.db
      .insert(schema.simNetopsCustomers)
      .values({ accountId: customer.externalId, body: customer, hash: idempotencyKey, puts: 1, lastPutAt: now })
      .onConflictDoUpdate({
        target: schema.simNetopsCustomers.accountId,
        set: { body: customer, hash: idempotencyKey, puts: sql`${schema.simNetopsCustomers.puts} + 1`, lastPutAt: now, updatedAt: now },
      });
    return { ok: true, status: 200 };
  }

  getControls(): Promise<ControlsPollResult> {
    return Promise.resolve({ ok: false, error: "modo simulado: no hay sondeo de controles" });
  }
}
