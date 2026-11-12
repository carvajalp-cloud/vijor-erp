import type { NetopsCustomer } from "../domain/customer.js";
import type { ControlsReport } from "../domain/webhook.js";

/**
 * The outbound side of the NetOps integration (CONTRACT §3.3, §3.4). `NETOPS_MODE` picks the adapter; only
 * `real-netops.client.ts` knows the NetOps HTTP API. Nothing leaves the ERP in simulated mode.
 */
export const NETOPS_CLIENT = Symbol("vijor.integraciones.netopsClient");

export type PushResult =
  | { ok: true; status: number }
  | { ok: false; status: number | "timeout" | "red"; error: string };

export type ControlsPollResult = { ok: true; report: ControlsReport } | { ok: false; error: string };

export interface NetopsClient {
  readonly mode: "simulated" | "real";
  /** Idempotent PUT of the customer snapshot; `idempotencyKey` = the snapshot hash. Never throws. */
  putCustomer(customer: NetopsCustomer, idempotencyKey: string): Promise<PushResult>;
  /** GET the controls report (real mode only; the simulated client answers an error). Never throws. */
  getControls(): Promise<ControlsPollResult>;
}
